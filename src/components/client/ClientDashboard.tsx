'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AppWindow,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  Cpu,
  CreditCard,
  Crown,
  Database,
  Download,
  Edit3,
  ExternalLink,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  LogOut,
  Menu,
  MessageSquarePlus,
  Moon,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Search,
  Send,
  Server,
  Shield,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { useSiteStore } from '@/lib/siteStore';
import { useTheme } from '@/components/ThemeProvider';
import type { AdminTicket } from '@/components/admin/adminData';

export interface ClientSession {
  name: string;
  email: string;
  domain: string;
  plan: string;
  provider: 'email' | 'google';
  signedInAt: string;
}

interface DomainEntry {
  id: string;
  domain: string;
  type: 'primary' | 'subdomain' | 'custom';
  ssl: boolean;
  status: 'Active' | 'Pending DNS';
  rootPath: string;
  createdAt: string;
}

interface InstalledApp {
  id: string;
  name: string;
  version: string;
  domain: string;
  path: string;
  adminUrl: string;
  status: 'Running' | 'Updating';
  installedAt: string;
}

interface DatabaseEntry {
  id: string;
  dbName: string;
  dbUser: string;
  host: string;
  sizeMb: number;
  createdAt: string;
}

interface VirtualFile {
  id: string;
  path: string;
  isFolder?: boolean;
  sizeBytes: number;
  updatedAt: string;
  content: string;
}

interface ClientWorkspace {
  domains: DomainEntry[];
  apps: InstalledApp[];
  databases: DatabaseEntry[];
  phpVersion: string;
  phpExtensions: Record<string, boolean>;
  files: VirtualFile[];
  ftpUsername: string;
  updatedAt: string;
}

type DashboardTab =
  | 'overview'
  | 'domains'
  | 'apps'
  | 'databases'
  | 'files'
  | 'support'
  | 'plans'
  | 'account';

interface ClientDashboardProps {
  session: ClientSession;
  onSignOut: () => Promise<void> | void;
  onPrimaryDomainChange?: (domain: string) => void;
}

const APP_CATALOG = [
  {
    id: 'wordpress',
    name: 'WordPress',
    version: '6.7.2',
    category: 'CMS & Blog',
    badge: 'Most Popular',
    desc: 'World-leading CMS with WooCommerce & SEO plugin compatibility.',
    defaultPath: '/',
    adminSuffix: '/wp-admin',
  },
  {
    id: 'woocommerce',
    name: 'WooCommerce Store',
    version: '9.5',
    category: 'E-Commerce',
    badge: 'Shop Ready',
    desc: 'Pre-tuned WordPress storefront ready for online payments & inventory.',
    defaultPath: '/shop',
    adminSuffix: '/shop/wp-admin',
  },
  {
    id: 'laravel',
    name: 'Laravel Framework',
    version: '11.x',
    category: 'PHP Framework',
    badge: 'PHP 8.3',
    desc: 'Clean MVC scaffold with Artisan-ready directory and .htaccess routing.',
    defaultPath: '/app',
    adminSuffix: '/app',
  },
  {
    id: 'phpbb',
    name: 'phpBB Forum',
    version: '3.3.14',
    category: 'Community',
    badge: 'Lightweight',
    desc: 'Fast community discussion board with MySQL backend and moderation tools.',
    defaultPath: '/forum',
    adminSuffix: '/forum/adm',
  },
  {
    id: 'mediawiki',
    name: 'MediaWiki',
    version: '1.43',
    category: 'Knowledge Base',
    badge: 'Docs',
    desc: 'Collaborative documentation & wiki engine used by large teams.',
    defaultPath: '/wiki',
    adminSuffix: '/wiki/Special:UserLogin',
  },
  {
    id: 'static',
    name: 'Static Landing Kit',
    version: '2.0',
    category: 'HTML5 / CSS',
    badge: 'Instant',
    desc: 'Clean SEO-ready HTML5 + Tailwind starter template inside htdocs.',
    defaultPath: '/landing',
    adminSuffix: '/landing',
  },
];

const PHP_VERSIONS = ['8.3', '8.2', '8.1', '7.4'];
const DEFAULT_PHP_EXTENSIONS: Record<string, boolean> = {
  OPcache: true,
  cURL: true,
  GD: true,
  mbstring: true,
  mysqli: true,
  zip: true,
  intl: true,
  imagick: false,
};

function sanitizeSlug(input: string, fallback = 'site'): string {
  const cleaned = input.toLowerCase().replace(/[^a-z0-9]/g, '');
  return cleaned || fallback;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function normalizePath(path: string): string {
  const cleaned = `/${path.replace(/\/+/g, '/').replace(/^\/+|\/+$/g, '')}`;
  return cleaned === '/' ? '/htdocs' : cleaned;
}

function getParentPath(path: string): string {
  const idx = path.lastIndexOf('/');
  if (idx <= 0) return '/htdocs';
  return path.slice(0, idx) || '/htdocs';
}

function getBaseName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function buildDefaultWorkspace(
  session: ClientSession,
  mysqlPrefix: string,
  defaultPhp: string
): ClientWorkspace {
  const safePrefix = sanitizeSlug(mysqlPrefix || 'fhh', 'fhh').slice(0, 8);
  const userSlug = sanitizeSlug(session.email.split('@')[0] || 'user', 'user').slice(0, 10);
  const existingDomain = String(session.domain || '').trim();
  const nowIso = new Date().toISOString();

  return {
    domains: existingDomain
      ? [
          {
            id: 'dom-primary',
            domain: existingDomain,
            type: 'primary',
            ssl: true,
            status: 'Active',
            rootPath: '/htdocs',
            createdAt: session.signedInAt || nowIso,
          },
        ]
      : [],
    apps: [],
    databases: [
      {
        id: 'db-main',
        dbName: `${safePrefix}_${userSlug}_wp`,
        dbUser: `${safePrefix}_${userSlug}`,
        host: `${safePrefix}sql.freehostinghub.com`,
        sizeMb: 12.4,
        createdAt: session.signedInAt || nowIso,
      },
    ],
    phpVersion: PHP_VERSIONS.includes(defaultPhp) ? defaultPhp : '8.2',
    phpExtensions: { ...DEFAULT_PHP_EXTENSIONS },
    files: [
      {
        id: 'dir-css',
        path: '/htdocs/css',
        isFolder: true,
        sizeBytes: 0,
        updatedAt: nowIso,
        content: '',
      },
      {
        id: 'dir-assets',
        path: '/htdocs/assets',
        isFolder: true,
        sizeBytes: 0,
        updatedAt: nowIso,
        content: '',
      },
      {
        id: 'file-css',
        path: '/htdocs/css/style.css',
        sizeBytes: 164,
        updatedAt: nowIso,
        content: `body {\n  margin: 0;\n  font-family: system-ui, -apple-system, sans-serif;\n  background: #0f172a;\n  color: #f8fafc;\n}\n`,
      },
      {
        id: 'file-index',
        path: '/htdocs/index.php',
        sizeBytes: 428,
        updatedAt: nowIso,
        content: `<?php\n// Free Hosting Hub Starter Page\nheader('Content-Type: text/html; charset=UTF-8');\n?>\n<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <title>${existingDomain || 'Welcome — Free Hosting Hub'}</title>\n    <link rel="stylesheet" href="/css/style.css" />\n  </head>\n  <body style="padding:48px;">\n    <h1>Your Hosting Space Is Ready!</h1>\n    <p>PHP Version: <?php echo phpversion(); ?></p>\n  </body>\n</html>\n`,
      },
      {
        id: 'file-htaccess',
        path: '/htdocs/.htaccess',
        sizeBytes: 128,
        updatedAt: nowIso,
        content: `RewriteEngine On\nRewriteCond %{HTTPS} !=on\nRewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]\nOptions -Indexes\n`,
      },
      {
        id: 'file-robots',
        path: '/htdocs/robots.txt',
        sizeBytes: 26,
        updatedAt: nowIso,
        content: `User-agent: *\nAllow: /\n`,
      },
    ],
    ftpUsername: `${safePrefix}_${userSlug}`,
    updatedAt: nowIso,
  };
}

function normalizeWorkspace(
  raw: Partial<ClientWorkspace> | null | undefined,
  fallback: ClientWorkspace
): ClientWorkspace {
  if (!raw || typeof raw !== 'object') return fallback;
  return {
    domains: Array.isArray(raw.domains) ? raw.domains : fallback.domains,
    apps: Array.isArray(raw.apps) ? raw.apps : fallback.apps,
    databases: Array.isArray(raw.databases) ? raw.databases : fallback.databases,
    phpVersion: typeof raw.phpVersion === 'string' && raw.phpVersion ? raw.phpVersion : fallback.phpVersion,
    phpExtensions:
      raw.phpExtensions && typeof raw.phpExtensions === 'object'
        ? { ...DEFAULT_PHP_EXTENSIONS, ...raw.phpExtensions }
        : fallback.phpExtensions,
    files: Array.isArray(raw.files) && raw.files.length > 0 ? raw.files : fallback.files,
    ftpUsername: typeof raw.ftpUsername === 'string' && raw.ftpUsername ? raw.ftpUsername : fallback.ftpUsername,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : fallback.updatedAt,
  };
}

export default function ClientDashboard({
  session,
  onSignOut,
  onPrimaryDomainChange,
}: ClientDashboardProps) {
  const { store } = useSiteStore();
  const { theme, toggleTheme, mounted: themeMounted } = useTheme();
  const settings = store.settings;

  const storageKey = `fhh_client_ws_${session.email.toLowerCase()}`;
  const ticketsFallbackKey = `fhh_client_tickets_${session.email.toLowerCase()}`;

  const defaultWorkspace = useMemo(
    () => buildDefaultWorkspace(session, settings.mysqlHostPrefix, settings.defaultPhpVersion),
    [session, settings.mysqlHostPrefix, settings.defaultPhpVersion]
  );

  const [activeTab, setActiveTab] = useState<DashboardTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [workspace, setWorkspace] = useState<ClientWorkspace>(defaultWorkspace);
  const [tickets, setTickets] = useState<AdminTicket[]>([]);
  const [loadingWorkspace, setLoadingWorkspace] = useState(true);
  const [syncState, setSyncState] = useState<'synced' | 'saving' | 'local'>('synced');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const subdomainOptions = useMemo(() => {
    const raw = String(settings.freeSubdomainList || '')
      .split(/[,\s]+/)
      .map((item) => item.trim().replace(/^\.+/, '').toLowerCase())
      .filter((item) => item.includes('.'));
    return raw.length > 0 ? raw : ['freehostinghub.com'];
  }, [settings.freeSubdomainList]);

  // Domain form state
  const [newDomainInput, setNewDomainInput] = useState('');
  const [newDomainMode, setNewDomainMode] = useState<'subdomain' | 'custom'>('subdomain');
  const [selectedSubdomainSuffix, setSelectedSubdomainSuffix] = useState(
    subdomainOptions[0] || 'freehostinghub.com'
  );

  // App installer form state
  const [installingAppId, setInstallingAppId] = useState<string | null>(null);
  const [appTargetDomain, setAppTargetDomain] = useState('');
  const [appSubPath, setAppSubPath] = useState('');

  // Database form state
  const [newDbSuffix, setNewDbSuffix] = useState('');

  // File manager state
  const [currentDir, setCurrentDir] = useState('/htdocs');
  const [fileSearch, setFileSearch] = useState('');
  const [editingFileId, setEditingFileId] = useState<string | null>(null);
  const [fileDraftContent, setFileDraftContent] = useState<string>('');
  const [createItemMode, setCreateItemMode] = useState<'none' | 'file' | 'folder'>('none');
  const [newItemName, setNewItemName] = useState('');
  const [renamingFileId, setRenamingFileId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  // Support ticket state
  const [ticketFilter, setTicketFilter] = useState<'all' | AdminTicket['status']>('all');
  const [ticketSearch, setTicketSearch] = useState('');
  const [showNewTicketModal, setShowNewTicketModal] = useState(false);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketCategory, setTicketCategory] = useState<AdminTicket['category']>('DNS & Domains');
  const [ticketPriority, setTicketPriority] = useState<AdminTicket['priority']>('medium');
  const [ticketMessage, setTicketMessage] = useState('');
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [ticketReplyText, setTicketReplyText] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);

  // Plans billing toggle
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('yearly');

  // Security / Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const showToast = (text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ text, type });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3200);
  };

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      showToast(`Copied "${value}"`);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      showToast('Copy failed — please copy manually.', 'err');
    }
  };

  useEffect(() => {
    let cancelled = false;
    async function loadWorkspace() {
      setLoadingWorkspace(true);
      let localWs: ClientWorkspace | null = null;
      let localTickets: AdminTicket[] = [];

      try {
        const cached = localStorage.getItem(storageKey);
        if (cached) localWs = normalizeWorkspace(JSON.parse(cached), defaultWorkspace);
        const cachedTickets = localStorage.getItem(ticketsFallbackKey);
        if (cachedTickets) localTickets = JSON.parse(cachedTickets) as AdminTicket[];
      } catch {
        // Ignore storage errors
      }

      try {
        const res = await fetch('/api/client/workspace', { credentials: 'include' });
        if (res.ok) {
          const data = await res.json();
          if (cancelled) return;
          const resolvedWs = normalizeWorkspace(data.workspace, localWs || defaultWorkspace);
          setWorkspace(resolvedWs);
          setTickets(Array.isArray(data.tickets) ? data.tickets : localTickets);
          setSyncState(data.dbConnected ? 'synced' : 'local');
          if (!data.workspace && data.dbConnected) {
            fetch('/api/client/workspace', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({ workspace: resolvedWs }),
            }).catch(() => {});
          }
          setLoadingWorkspace(false);
          return;
        }
      } catch {
        // Fallback for offline preview
      }

      if (!cancelled) {
        setWorkspace(localWs || defaultWorkspace);
        setTickets(localTickets);
        setSyncState('local');
        setLoadingWorkspace(false);
      }
    }

    loadWorkspace();
    return () => {
      cancelled = true;
    };
  }, [defaultWorkspace, storageKey, ticketsFallbackKey]);

  const primaryDomain = useMemo(() => {
    const entry = workspace.domains.find((d) => d.type === 'primary') || workspace.domains[0];
    return entry?.domain || '';
  }, [workspace.domains]);

  const editingFile = useMemo(
    () => workspace.files.find((f) => f.id === editingFileId && !f.isFolder) || null,
    [workspace.files, editingFileId]
  );

  useEffect(() => {
    if (editingFile) {
      setFileDraftContent(editingFile.content);
    }
  }, [editingFile]);

  const persistWorkspace = async (next: ClientWorkspace, successMessage?: string) => {
    const stamped: ClientWorkspace = { ...next, updatedAt: new Date().toISOString() };
    setWorkspace(stamped);
    setSyncState('saving');

    const nextPrimary =
      (stamped.domains.find((d) => d.type === 'primary') || stamped.domains[0])?.domain || '';
    if (onPrimaryDomainChange) {
      onPrimaryDomainChange(nextPrimary);
    }

    try {
      localStorage.setItem(storageKey, JSON.stringify(stamped));
    } catch {
      // Ignore quota errors
    }

    try {
      const res = await fetch('/api/client/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ workspace: stamped }),
      });
      if (res.ok) {
        const data = await res.json();
        setSyncState(data.dbConnected ? 'synced' : 'local');
        if (successMessage) showToast(successMessage);
        return;
      }
    } catch {
      // Local fallback retained
    }

    setSyncState('local');
    if (successMessage) showToast(successMessage);
  };

  // Domain handlers
  const handleAddDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawInput = newDomainInput.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!rawInput || rawInput.length < 3) {
      showToast('Enter a valid domain or subdomain name.', 'err');
      return;
    }

    const fullDomain =
      newDomainMode === 'subdomain'
        ? `${sanitizeSlug(rawInput, 'site')}.${selectedSubdomainSuffix}`
        : rawInput;

    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(fullDomain)) {
      showToast('Invalid domain format (e.g. mybrand.com).', 'err');
      return;
    }

    if (workspace.domains.some((d) => d.domain.toLowerCase() === fullDomain)) {
      showToast('This domain is already connected to your account.', 'err');
      return;
    }

    const isFirstDomain = workspace.domains.length === 0;
    const newEntry: DomainEntry = {
      id: `dom-${Date.now()}`,
      domain: fullDomain,
      type: isFirstDomain ? 'primary' : newDomainMode === 'subdomain' ? 'subdomain' : 'custom',
      ssl: newDomainMode === 'subdomain',
      status: newDomainMode === 'subdomain' ? 'Active' : 'Pending DNS',
      rootPath: isFirstDomain ? '/htdocs' : `/htdocs/${fullDomain}`,
      createdAt: new Date().toISOString(),
    };

    setNewDomainInput('');
    await persistWorkspace(
      { ...workspace, domains: [...workspace.domains, newEntry] },
      `${fullDomain} created and linked to your account.`
    );
  };

  const handleSetPrimaryDomain = async (domainId: string) => {
    const updated = workspace.domains.map((d) => ({
      ...d,
      type: (d.id === domainId ? 'primary' : d.domain.endsWith('.com') || !subdomainOptions.some((s) => d.domain.endsWith(s)) ? 'custom' : 'subdomain') as DomainEntry['type'],
    }));
    await persistWorkspace({ ...workspace, domains: updated }, 'Primary website updated.');
  };

  const handleToggleSsl = async (domainId: string) => {
    const updated = workspace.domains.map((d) =>
      d.id === domainId ? { ...d, ssl: !d.ssl } : d
    );
    await persistWorkspace({ ...workspace, domains: updated }, 'SSL certificate preference updated.');
  };

  const handleRemoveDomain = async (domainId: string) => {
    const target = workspace.domains.find((d) => d.id === domainId);
    if (!target) return;
    const remaining = workspace.domains.filter((d) => d.id !== domainId);
    if (target.type === 'primary' && remaining.length > 0) {
      remaining[0] = { ...remaining[0], type: 'primary' };
    }
    await persistWorkspace({ ...workspace, domains: remaining }, `${target.domain} removed.`);
  };

  // App handlers
  const handleDeployApp = async (e: React.FormEvent) => {
    e.preventDefault();
    const catalogItem = APP_CATALOG.find((a) => a.id === installingAppId);
    if (!catalogItem) return;

    const targetDomain = appTargetDomain || workspace.domains[0]?.domain || '';
    if (!targetDomain) {
      showToast('Please create a subdomain or custom domain first in Websites & Domains.', 'err');
      return;
    }

    const cleanPath = appSubPath.trim()
      ? `/${appSubPath.trim().replace(/^\/+|\/+$/g, '')}`
      : catalogItem.defaultPath;

    const deployed: InstalledApp = {
      id: `app-${Date.now()}`,
      name: catalogItem.name,
      version: catalogItem.version,
      domain: targetDomain,
      path: cleanPath,
      adminUrl: `https://${targetDomain}${cleanPath === '/' ? catalogItem.adminSuffix : `${cleanPath}/admin`}`,
      status: 'Running',
      installedAt: new Date().toISOString(),
    };

    setInstallingAppId(null);
    setAppSubPath('');
    await persistWorkspace(
      { ...workspace, apps: [deployed, ...workspace.apps] },
      `${catalogItem.name} deployed on ${targetDomain}${cleanPath}.`
    );
  };

  const handleUninstallApp = async (appId: string) => {
    const target = workspace.apps.find((a) => a.id === appId);
    await persistWorkspace(
      { ...workspace, apps: workspace.apps.filter((a) => a.id !== appId) },
      target ? `${target.name} removed.` : 'Application removed.'
    );
  };

  // Database handlers
  const handleCreateDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    const maxDb = parseInt(String(settings.freeMysqlDatabases), 10) || 2;
    if (workspace.databases.length >= maxDb) {
      showToast(`Free plan limit reached (${maxDb} MySQL databases). Check Plans for more.`, 'err');
      return;
    }

    const prefix = sanitizeSlug(settings.mysqlHostPrefix || 'fhh', 'fhh').slice(0, 8);
    const slug = sanitizeSlug(newDbSuffix, 'app').slice(0, 12);
    const dbName = `${prefix}_${slug}_${Math.floor(10 + Math.random() * 89)}`;

    const created: DatabaseEntry = {
      id: `db-${Date.now()}`,
      dbName,
      dbUser: workspace.ftpUsername || `${prefix}_user`,
      host: `${prefix}sql.freehostinghub.com`,
      sizeMb: 0.2,
      createdAt: new Date().toISOString(),
    };

    setNewDbSuffix('');
    await persistWorkspace(
      { ...workspace, databases: [...workspace.databases, created] },
      `MySQL database ${dbName} provisioned.`
    );
  };

  const handleDeleteDatabase = async (dbId: string) => {
    if (workspace.databases.length <= 1) {
      showToast('Keep at least one active MySQL database.', 'err');
      return;
    }
    await persistWorkspace(
      { ...workspace, databases: workspace.databases.filter((d) => d.id !== dbId) },
      'Database deleted.'
    );
  };

  // Proper File Manager computations & handlers
  const directoryItems = useMemo(() => {
    const items = workspace.files.filter((f) => getParentPath(f.path) === currentDir && f.path !== currentDir);
    const filtered = fileSearch.trim()
      ? items.filter((f) => getBaseName(f.path).toLowerCase().includes(fileSearch.trim().toLowerCase()))
      : items;
    return filtered.sort((a, b) => {
      if (Boolean(a.isFolder) !== Boolean(b.isFolder)) {
        return a.isFolder ? -1 : 1;
      }
      return getBaseName(a.path).localeCompare(getBaseName(b.path));
    });
  }, [workspace.files, currentDir, fileSearch]);

  const breadcrumbs = useMemo(() => {
    const parts = currentDir.split('/').filter(Boolean);
    return parts.map((part, idx) => ({
      label: part,
      path: `/${parts.slice(0, idx + 1).join('/')}`,
    }));
  }, [currentDir]);

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawName = newItemName.trim().replace(/[/\\]/g, '').replace(/\.\./g, '');
    if (!rawName) {
      showToast('Enter a valid name.', 'err');
      return;
    }
    const targetPath = normalizePath(`${currentDir}/${rawName}`);
    if (workspace.files.some((f) => f.path.toLowerCase() === targetPath.toLowerCase())) {
      showToast('An item with that name already exists in this folder.', 'err');
      return;
    }

    const isFolder = createItemMode === 'folder';
    const created: VirtualFile = {
      id: `${isFolder ? 'dir' : 'file'}-${Date.now()}`,
      path: targetPath,
      isFolder,
      sizeBytes: isFolder ? 0 : 48,
      updatedAt: new Date().toISOString(),
      content: isFolder ? '' : `<!-- ${rawName} -->\n<h1>Created in ${currentDir}</h1>\n`,
    };

    setNewItemName('');
    setCreateItemMode('none');
    if (!isFolder) {
      setEditingFileId(created.id);
    }
    await persistWorkspace(
      { ...workspace, files: [...workspace.files, created] },
      `${isFolder ? 'Folder' : 'File'} ${rawName} created.`
    );
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 512 * 1024) {
      showToast('Browser File Manager uploads are limited to 512 KB. Use FTPS for larger files.', 'err');
      return;
    }
    try {
      const content = await file.text();
      const targetPath = normalizePath(`${currentDir}/${file.name.replace(/[/\\]/g, '')}`);
      const existing = workspace.files.find((f) => f.path.toLowerCase() === targetPath.toLowerCase());
      const nowIso = new Date().toISOString();
      const updatedFiles = existing
        ? workspace.files.map((f) =>
            f.id === existing.id ? { ...f, content, sizeBytes: file.size, updatedAt: nowIso } : f
          )
        : [
            ...workspace.files,
            {
              id: `file-${Date.now()}`,
              path: targetPath,
              isFolder: false,
              sizeBytes: file.size,
              updatedAt: nowIso,
              content,
            },
          ];
      await persistWorkspace({ ...workspace, files: updatedFiles }, `Uploaded ${file.name} to ${currentDir}`);
    } catch {
      showToast('Could not read uploaded file as text/code.', 'err');
    }
  };

  const handleSaveFile = async () => {
    if (!editingFile) return;
    const updatedFiles = workspace.files.map((f) =>
      f.id === editingFile.id
        ? {
            ...f,
            content: fileDraftContent,
            sizeBytes: new Blob([fileDraftContent]).size,
            updatedAt: new Date().toISOString(),
          }
        : f
    );
    await persistWorkspace({ ...workspace, files: updatedFiles }, `Saved ${editingFile.path}`);
  };

  const handleConfirmRename = async (item: VirtualFile) => {
    const cleanNewName = renameDraft.trim().replace(/[/\\]/g, '').replace(/\.\./g, '');
    if (!cleanNewName) {
      setRenamingFileId(null);
      return;
    }
    const parent = getParentPath(item.path);
    const nextPath = normalizePath(`${parent}/${cleanNewName}`);
    if (
      nextPath.toLowerCase() !== item.path.toLowerCase() &&
      workspace.files.some((f) => f.path.toLowerCase() === nextPath.toLowerCase())
    ) {
      showToast('Name already exists in this directory.', 'err');
      return;
    }

    const oldPrefix = `${item.path}/`;
    const nextPrefix = `${nextPath}/`;
    const updatedFiles = workspace.files.map((f) => {
      if (f.id === item.id) return { ...f, path: nextPath, updatedAt: new Date().toISOString() };
      if (item.isFolder && f.path.startsWith(oldPrefix)) {
        return { ...f, path: `${nextPrefix}${f.path.slice(oldPrefix.length)}` };
      }
      return f;
    });
    setRenamingFileId(null);
    await persistWorkspace({ ...workspace, files: updatedFiles }, `Renamed to ${cleanNewName}`);
  };

  const handleDownloadFile = (file: VirtualFile) => {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = getBaseName(file.path);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDeleteFile = async (item: VirtualFile) => {
    if (!item.isFolder && workspace.files.filter((f) => !f.isFolder).length <= 1) {
      showToast('Keep at least one file in htdocs.', 'err');
      return;
    }
    const prefix = `${item.path}/`;
    const remaining = workspace.files.filter(
      (f) => f.id !== item.id && !(item.isFolder && f.path.startsWith(prefix))
    );
    if (editingFileId === item.id) {
      setEditingFileId(null);
    }
    await persistWorkspace({ ...workspace, files: remaining }, `Deleted ${getBaseName(item.path)}`);
  };

  // Support handlers
  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketSubject.trim() || !ticketMessage.trim()) {
      showToast('Please enter both a subject and message.', 'err');
      return;
    }
    setSubmittingTicket(true);

    try {
      const res = await fetch('/api/client/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          subject: ticketSubject.trim(),
          category: ticketCategory,
          priority: ticketPriority,
          message: ticketMessage.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.ticket) {
        const nextTickets = [data.ticket as AdminTicket, ...tickets];
        setTickets(nextTickets);
        localStorage.setItem(ticketsFallbackKey, JSON.stringify(nextTickets));
        setActiveTicketId(data.ticket.id);
        setTicketSubject('');
        setTicketMessage('');
        setShowNewTicketModal(false);
        showToast('Support ticket submitted to our engineering team.');
        setSubmittingTicket(false);
        return;
      }
      if (res.status >= 400 && data.error) {
        showToast(data.error, 'err');
        setSubmittingTicket(false);
        return;
      }
    } catch {
      // Offline preview fallback
    }

    const fallbackTicket: AdminTicket = {
      id: `TKT-${Math.floor(1000 + Math.random() * 9000)}`,
      subject: ticketSubject.trim(),
      userEmail: session.email,
      category: ticketCategory,
      priority: ticketPriority,
      status: 'open',
      updatedAt: 'Just now',
      messages: [
        {
          sender: 'user',
          text: ticketMessage.trim(),
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ],
    };
    const nextTickets = [fallbackTicket, ...tickets];
    setTickets(nextTickets);
    try {
      localStorage.setItem(ticketsFallbackKey, JSON.stringify(nextTickets));
    } catch {
      // Ignore
    }
    setActiveTicketId(fallbackTicket.id);
    setTicketSubject('');
    setTicketMessage('');
    setShowNewTicketModal(false);
    setSubmittingTicket(false);
    showToast('Support ticket created.');
  };

  const handleReplyTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !ticketReplyText.trim()) return;
    const text = ticketReplyText.trim();
    const targetId = activeTicket.id;
    setTicketReplyText('');

    try {
      const res = await fetch('/api/client/tickets/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ticketId: targetId, text }),
      });
      const data = await res.json();
      if (res.ok && data.ticket) {
        const next = tickets.map((t) => (t.id === targetId ? (data.ticket as AdminTicket) : t));
        setTickets(next);
        localStorage.setItem(ticketsFallbackKey, JSON.stringify(next));
        showToast('Reply delivered.');
        return;
      }
    } catch {
      // Fallback below
    }

    const next = tickets.map((t) =>
      t.id === targetId
        ? {
            ...t,
            status: 'open' as const,
            updatedAt: 'Just now',
            messages: [
              ...t.messages,
              {
                sender: 'user' as const,
                text,
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              },
            ],
          }
        : t
    );
    setTickets(next);
    try {
      localStorage.setItem(ticketsFallbackKey, JSON.stringify(next));
    } catch {
      // Ignore
    }
    showToast('Reply sent.');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      showToast('New password must be at least 8 characters.', 'err');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      showToast('New passwords do not match.', 'err');
      return;
    }
    setUpdatingPassword(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(data.error || 'Could not update password.', 'err');
      } else {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmNewPassword('');
        showToast(data.message || 'Password updated securely.');
      }
    } catch {
      showToast('Unable to reach auth server right now.', 'err');
    } finally {
      setUpdatingPassword(false);
    }
  };

  const triggerSignOut = async () => {
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  };

  const navItems: {
    id: DashboardTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
  }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    {
      id: 'domains',
      label: 'Websites & Domains',
      icon: Globe,
      badge: workspace.domains.length > 0 ? String(workspace.domains.length) : undefined,
    },
    { id: 'apps', label: '1-Click Apps', icon: AppWindow, badge: String(workspace.apps.length) },
    { id: 'databases', label: 'Databases & PHP', icon: Database, badge: `PHP ${workspace.phpVersion}` },
    {
      id: 'files',
      label: 'File Manager',
      icon: FolderOpen,
      badge: String(workspace.files.filter((f) => !f.isFolder).length),
    },
    {
      id: 'support',
      label: 'Support Tickets',
      icon: LifeBuoy,
      badge: tickets.length > 0 ? String(tickets.length) : undefined,
    },
    { id: 'plans', label: 'Plans', icon: Crown, badge: 'Upgrade' },
    { id: 'account', label: 'Account & Security', icon: ShieldCheck },
  ];

  const filteredTickets = useMemo(() => {
    return tickets.filter((t) => {
      if (ticketFilter !== 'all' && t.status !== ticketFilter) return false;
      if (ticketSearch.trim()) {
        const q = ticketSearch.trim().toLowerCase();
        return (
          t.subject.toLowerCase().includes(q) ||
          t.id.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [tickets, ticketFilter, ticketSearch]);

  const activeTicket =
    filteredTickets.find((t) => t.id === activeTicketId) ||
    filteredTickets[0] ||
    tickets[0] ||
    null;

  const ticketCounts = useMemo(
    () => ({
      total: tickets.length,
      open: tickets.filter((t) => t.status === 'open').length,
      inProgress: tickets.filter((t) => t.status === 'in_progress').length,
      resolved: tickets.filter((t) => t.status === 'resolved').length,
    }),
    [tickets]
  );

  const usedDiskMb = Math.round(
    24 +
      workspace.apps.length * 42 +
      workspace.databases.reduce((sum, d) => sum + (d.sizeMb || 0), 0) +
      workspace.files.reduce((sum, f) => sum + (f.sizeBytes || 0) / 1024, 0) * 0.05
  );
  const diskPercent = Math.min(92, Math.max(2, Math.round((usedDiskMb / 5120) * 100)));

  const filteredQuickCommands = [
    { label: 'Create Subdomain / Add Domain', tab: 'domains' as DashboardTab },
    { label: 'Install WordPress', tab: 'apps' as DashboardTab },
    { label: 'Create MySQL Database', tab: 'databases' as DashboardTab },
    { label: 'Switch PHP Version', tab: 'databases' as DashboardTab },
    { label: 'Open File Manager (htdocs)', tab: 'files' as DashboardTab },
    { label: 'Open Support Ticket', tab: 'support' as DashboardTab },
    { label: 'Compare Hosting Plans', tab: 'plans' as DashboardTab },
    { label: 'Change Account Password', tab: 'account' as DashboardTab },
  ].filter((item) => !searchQuery.trim() || item.label.toLowerCase().includes(searchQuery.toLowerCase()));

  return (
    <div className="fixed inset-0 z-50 flex bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-[70] flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-2xl border text-xs font-semibold backdrop-blur-md transition-all ${
            toast.type === 'ok'
              ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/90 border-rose-500/40 text-rose-200'
          }`}
        >
          {toast.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <ShieldCheck className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* New Ticket Modal */}
      {showNewTicketModal && (
        <div className="fixed inset-0 z-[65] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateTicket}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                  <MessageSquarePlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold">Create Priority Support Ticket</h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Average engineer response under 2 hours
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowNewTicketModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Subject
                </label>
                <input
                  type="text"
                  required
                  value={ticketSubject}
                  onChange={(e) => setTicketSubject(e.target.value)}
                  placeholder="e.g. Custom domain SSL pending or PHP memory adjustment"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Department
                  </label>
                  <select
                    value={ticketCategory}
                    onChange={(e) => setTicketCategory(e.target.value as AdminTicket['category'])}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                  >
                    <option value="DNS & Domains">DNS & Domains</option>
                    <option value="WordPress & PHP">WordPress & PHP</option>
                    <option value="Billing & Upgrade">Billing & Upgrade</option>
                    <option value="Abuse Report">Abuse Report</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Urgency
                  </label>
                  <select
                    value={ticketPriority}
                    onChange={(e) => setTicketPriority(e.target.value as AdminTicket['priority'])}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                  >
                    <option value="low">Low Priority</option>
                    <option value="medium">Medium Priority</option>
                    <option value="high">High Priority</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Detailed Description
                </label>
                <textarea
                  rows={5}
                  required
                  value={ticketMessage}
                  onChange={(e) => setTicketMessage(e.target.value)}
                  placeholder="Share domain name, steps, or error message so our engineers can solve it quickly..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowNewTicketModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingTicket}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shadow-lg shadow-emerald-500/20"
              >
                <Send className="w-3.5 h-3.5" />
                {submittingTicket ? 'Submitting...' : 'Submit Ticket'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm lg:hidden"
        />
      )}

      {/* Left Sidebar (clean, without Active Hosting / Free Forever card) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 bg-slate-900 text-slate-100 border-r border-slate-800 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-800 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5 group">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-500 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <Server className="w-5 h-5 text-white" />
            </div>
            <div>
              <p className="text-sm font-extrabold tracking-tight text-white leading-none">
                {settings.brandName || 'FreeHostingHub'}
              </p>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400 mt-1">
                Client hPanel
              </p>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-all ${
                  active
                    ? 'bg-gradient-to-r from-emerald-500/20 to-teal-500/10 text-emerald-300 border border-emerald-500/30 shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/70 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-400' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge && (
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      item.id === 'plans'
                        ? 'bg-amber-500/20 text-amber-300'
                        : active
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Actions */}
        <div className="p-4 border-t border-slate-800 space-y-2">
          <div className="flex items-center justify-between px-2 py-1 text-[11px] text-slate-400">
            <span>Cloud Sync</span>
            <span
              className={`font-semibold ${
                syncState === 'synced'
                  ? 'text-emerald-400'
                  : syncState === 'saving'
                  ? 'text-amber-400'
                  : 'text-sky-400'
              }`}
            >
              {syncState === 'synced' ? 'D1 Live' : syncState === 'saving' ? 'Saving...' : 'Local Cache'}
            </span>
          </div>
          <Link
            href="/"
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Visit Public Site
          </Link>
          <button
            type="button"
            onClick={triggerSignOut}
            disabled={signingOut}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-300 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            {signingOut ? 'Signing Out...' : 'Sign Out'}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Bar */}
        <header className="h-16 px-4 sm:px-6 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="relative hidden sm:block w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Quick search (Subdomain, File Manager, PHP...)"
                className="w-full pl-9 pr-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              />
              {searchQuery.trim() && filteredQuickCommands.length > 0 && (
                <div className="absolute left-0 right-0 top-10 z-40 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-1">
                  {filteredQuickCommands.map((cmd) => (
                    <button
                      key={cmd.label}
                      type="button"
                      onClick={() => {
                        setActiveTab(cmd.tab);
                        setSearchQuery('');
                      }}
                      className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 flex items-center justify-between"
                    >
                      <span>{cmd.label}</span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('plans')}
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-xs font-bold text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 transition-colors"
            >
              <Crown className="w-3.5 h-3.5" />
              {session.plan}
            </button>
            {themeMounted && (
              <button
                type="button"
                onClick={toggleTheme}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:border-emerald-500/40"
                aria-label="Toggle theme"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            )}
            <div className="flex items-center gap-2 pl-2 border-l border-slate-200 dark:border-slate-700">
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-xs font-extrabold flex items-center justify-center">
                {(session.name || session.email).slice(0, 2).toUpperCase()}
              </div>
              <div className="hidden sm:block leading-tight">
                <p className="text-xs font-bold text-slate-900 dark:text-white truncate max-w-[140px]">
                  {session.name}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-semibold">
                  {session.provider === 'google' ? 'Google SSO' : 'Email Auth'}
                </p>
              </div>
            </div>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 space-y-6">
          {loadingWorkspace ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 animate-pulse">
              {[1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="h-32 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              ))}
            </div>
          ) : (
            <>
              {/* OVERVIEW TAB (Clean, without the Welcome Hero Card) */}
              {activeTab === 'overview' && (
                <div className="space-y-6">
                  {/* Primary Domain Status Strip */}
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shadow-sm">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                        <Globe className="w-5 h-5 text-emerald-500" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                          Primary Hosted Website
                        </p>
                        {primaryDomain ? (
                          <div className="flex flex-wrap items-center gap-2 mt-0.5">
                            <span className="font-mono text-base font-extrabold truncate">{primaryDomain}</span>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                              SSL Active
                            </span>
                          </div>
                        ) : (
                          <p className="text-sm font-bold text-slate-700 dark:text-slate-200 mt-0.5">
                            No website or subdomain created yet
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!primaryDomain ? (
                        <button
                          type="button"
                          onClick={() => setActiveTab('domains')}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shadow-sm"
                        >
                          <Plus className="w-4 h-4" />
                          Create Free Subdomain
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setActiveTab('domains')}
                          className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-emerald-500/40"
                        >
                          Manage Domains
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveTab('plans')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30 text-xs font-bold hover:bg-amber-500/25"
                      >
                        <Crown className="w-3.5 h-3.5" />
                        Plans
                      </button>
                    </div>
                  </div>

                  {/* Resource Quotas */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 shadow-sm">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <span className="flex items-center gap-1.5">
                          <HardDrive className="w-4 h-4 text-emerald-500" /> NVMe Disk Storage
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white">{diskPercent}%</span>
                      </div>
                      <p className="text-lg font-extrabold">
                        {usedDiskMb} MB <span className="text-xs font-medium text-slate-400">/ {settings.freeDiskQuota}</span>
                      </p>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${diskPercent}%` }} />
                      </div>
                    </div>

                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 shadow-sm">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <span className="flex items-center gap-1.5">
                          <Activity className="w-4 h-4 text-sky-500" /> Monthly Bandwidth
                        </span>
                        <span className="font-bold text-emerald-500">Unmetered</span>
                      </div>
                      <p className="text-lg font-extrabold">{settings.freeBandwidthQuota}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Daily hits cap: {settings.freeDailyHitsLimit}
                      </p>
                    </div>

                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 shadow-sm">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <span className="flex items-center gap-1.5">
                          <Cpu className="w-4 h-4 text-indigo-500" /> Inodes & Runtime
                        </span>
                        <span className="font-bold text-indigo-500">PHP {workspace.phpVersion}</span>
                      </div>
                      <p className="text-lg font-extrabold">
                        {workspace.files.length * 140}{' '}
                        <span className="text-xs font-medium text-slate-400">/ {settings.freeInodesLimit}</span>
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {Object.values(workspace.phpExtensions).filter(Boolean).length} extensions enabled
                      </p>
                    </div>

                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 shadow-sm">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <span className="flex items-center gap-1.5">
                          <Database className="w-4 h-4 text-amber-500" /> MySQL & Apps
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {workspace.databases.length} / {settings.freeMysqlDatabases}
                        </span>
                      </div>
                      <p className="text-lg font-extrabold">{workspace.apps.length} Apps Active</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {workspace.domains.length} domain{workspace.domains.length === 1 ? '' : 's'} connected
                      </p>
                    </div>
                  </div>

                  {/* Quick Shortcuts + Server Details */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="lg:col-span-2 space-y-6">
                      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
                        <h2 className="text-base font-extrabold flex items-center gap-2">
                          <Terminal className="w-4 h-4 text-emerald-500" />
                          Hosting Control Shortcuts
                        </h2>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                          {[
                            { label: 'Domains & SSL', sub: 'Create subdomain or DNS', tab: 'domains' as DashboardTab, icon: Globe },
                            { label: '1-Click Apps', sub: 'Deploy WordPress & CMS', tab: 'apps' as DashboardTab, icon: Rocket },
                            { label: 'Databases & PHP', sub: `PHP ${workspace.phpVersion} + MySQL`, tab: 'databases' as DashboardTab, icon: Database },
                            { label: 'File Manager', sub: 'Browse & edit htdocs', tab: 'files' as DashboardTab, icon: FolderOpen },
                            { label: 'Support Tickets', sub: 'Priority engineer chat', tab: 'support' as DashboardTab, icon: LifeBuoy },
                            { label: 'Plans & Upgrades', sub: 'Compare cloud tiers', tab: 'plans' as DashboardTab, icon: Crown },
                          ].map((card) => {
                            const Icon = card.icon;
                            return (
                              <button
                                key={card.label}
                                type="button"
                                onClick={() => setActiveTab(card.tab)}
                                className="text-left p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-emerald-500/40 hover:bg-emerald-50/40 dark:hover:bg-emerald-500/5 transition-all group"
                              >
                                <Icon className="w-5 h-5 text-emerald-500 mb-2 group-hover:scale-110 transition-transform" />
                                <p className="text-xs font-bold text-slate-900 dark:text-white">{card.label}</p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{card.sub}</p>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Node Service Health */}
                      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-3">
                        <h2 className="text-sm font-extrabold flex items-center gap-2">
                          <Shield className="w-4 h-4 text-emerald-500" />
                          Live Infrastructure & Security Health
                        </h2>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                          {[
                            { name: 'Cloudflare Edge CDN & HTTP/3', state: 'Operational' },
                            { name: `AutoSSL (${settings.autoSslProvider})`, state: settings.forceHttpsDefault ? 'HTTPS Enforced' : 'Ready' },
                            { name: `PHP-FPM ${workspace.phpVersion} Worker`, state: 'Healthy' },
                            { name: 'CageFS Tenant Isolation', state: settings.cageFsIsolation ? 'Active' : 'Standard' },
                          ].map((svc) => (
                            <div
                              key={svc.name}
                              className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60"
                            >
                              <span className="font-semibold text-slate-700 dark:text-slate-200">{svc.name}</span>
                              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-500">
                                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                                {svc.state}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Server & DNS Details */}
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-3 h-fit">
                      <h2 className="text-base font-extrabold flex items-center gap-2">
                        <Server className="w-4 h-4 text-sky-500" />
                        Server & DNS Details
                      </h2>
                      <div className="space-y-2 text-xs">
                        {[
                          { label: 'Control Panel', value: settings.controlPanelHost },
                          { label: 'FTP Host', value: settings.ftpHost },
                          { label: 'FTP Username', value: workspace.ftpUsername },
                          { label: 'Shared Server IP', value: settings.sharedServerIp },
                          { label: 'Nameserver 1', value: settings.nameserver1 },
                          { label: 'Nameserver 2', value: settings.nameserver2 },
                        ].map((row) => (
                          <div
                            key={row.label}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60"
                          >
                            <div className="min-w-0">
                              <p className="text-[10px] font-semibold uppercase text-slate-400">{row.label}</p>
                              <p className="font-mono text-xs font-semibold truncate">{row.value}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => copyValue(row.label, row.value)}
                              className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500"
                              title={`Copy ${row.label}`}
                            >
                              {copiedKey === row.label ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* WEBSITES & DOMAINS TAB */}
              {activeTab === 'domains' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-extrabold">Websites & Domains</h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Create your free subdomain manually or attach a custom domain with automatic SSL protection.
                    </p>
                  </div>

                  {/* Add Domain Form */}
                  <form
                    onSubmit={handleAddDomain}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setNewDomainMode('subdomain')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                          newDomainMode === 'subdomain'
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        Create Free Subdomain
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewDomainMode('custom')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                          newDomainMode === 'custom'
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        Connect Custom Domain (.com, .in, etc.)
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3">
                      <input
                        type="text"
                        value={newDomainInput}
                        onChange={(e) => setNewDomainInput(e.target.value)}
                        placeholder={newDomainMode === 'subdomain' ? 'Choose subdomain (e.g. mybrand)' : 'yourdomain.com'}
                        className="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                      />
                      {newDomainMode === 'subdomain' && (
                        <select
                          value={selectedSubdomainSuffix}
                          onChange={(e) => setSelectedSubdomainSuffix(e.target.value)}
                          className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-semibold"
                        >
                          {subdomainOptions.map((ext) => (
                            <option key={ext} value={ext}>
                              .{ext}
                            </option>
                          ))}
                        </select>
                      )}
                      <button
                        type="submit"
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shadow-md"
                      >
                        <Plus className="w-4 h-4" />
                        {newDomainMode === 'subdomain' ? 'Generate Subdomain' : 'Connect Domain'}
                      </button>
                    </div>

                    {newDomainMode === 'custom' && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Point your domain Nameservers to{' '}
                        <span className="font-mono font-semibold">{settings.nameserver1}</span> &amp;{' '}
                        <span className="font-mono font-semibold">{settings.nameserver2}</span> (or A record{' '}
                        <span className="font-mono font-semibold">{settings.sharedServerIp}</span>).
                      </p>
                    )}
                  </form>

                  {/* Connected Domains List or Clean Empty State */}
                  {workspace.domains.length === 0 ? (
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-2">
                      <Globe className="w-8 h-8 text-emerald-500 mx-auto" />
                      <h3 className="text-sm font-extrabold">No Websites Created Yet</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                        We do not auto-assign subdomains at signup. Choose your preferred subdomain name or attach your custom domain above whenever you are ready.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
                      <div className="divide-y divide-slate-200 dark:divide-slate-800">
                        {workspace.domains.map((dom) => (
                          <div
                            key={dom.id}
                            className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
                          >
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-sm font-bold">{dom.domain}</span>
                                <span
                                  className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                                    dom.type === 'primary'
                                      ? 'bg-indigo-500/15 text-indigo-400'
                                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {dom.type}
                                </span>
                                <span
                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                    dom.status === 'Active'
                                      ? 'bg-emerald-500/15 text-emerald-500'
                                      : 'bg-amber-500/15 text-amber-500'
                                  }`}
                                >
                                  {dom.status}
                                </span>
                              </div>
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                Document Root: <span className="font-mono">{dom.rootPath}</span>
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {dom.type !== 'primary' && (
                                <button
                                  type="button"
                                  onClick={() => handleSetPrimaryDomain(dom.id)}
                                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-indigo-500/40"
                                >
                                  Set Primary
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleToggleSsl(dom.id)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                                  dom.ssl
                                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                                    : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'
                                }`}
                              >
                                <Lock className="w-3.5 h-3.5" />
                                {dom.ssl ? 'SSL Active' : 'Enable SSL'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveDomain(dom.id)}
                                className="p-2 rounded-xl border border-rose-500/30 text-rose-500 hover:bg-rose-500/10"
                                title="Remove domain"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 1-CLICK APPS TAB */}
              {activeTab === 'apps' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-extrabold">1-Click App Installer</h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Launch WordPress, WooCommerce, Laravel, or forums in seconds directly onto your connected domains.
                    </p>
                  </div>

                  {installingAppId && (
                    <form
                      onSubmit={handleDeployApp}
                      className="rounded-2xl bg-emerald-950/20 dark:bg-emerald-950/40 border border-emerald-500/30 p-5 space-y-4"
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-extrabold">
                          Configure Deployment: {APP_CATALOG.find((a) => a.id === installingAppId)?.name}
                        </h3>
                        <button
                          type="button"
                          onClick={() => setInstallingAppId(null)}
                          className="text-xs text-slate-400 hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>
                      {workspace.domains.length === 0 ? (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 text-xs text-amber-300">
                          <span>Please create a subdomain or connect a domain before installing an app.</span>
                          <button
                            type="button"
                            onClick={() => {
                              setInstallingAppId(null);
                              setActiveTab('domains');
                            }}
                            className="px-3.5 py-2 rounded-lg bg-amber-500 text-slate-950 font-bold shrink-0"
                          >
                            Create Domain First
                          </button>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <select
                            value={appTargetDomain || workspace.domains[0]?.domain || ''}
                            onChange={(e) => setAppTargetDomain(e.target.value)}
                            className="px-3 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                          >
                            {workspace.domains.map((d) => (
                              <option key={d.id} value={d.domain}>
                                {d.domain}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={appSubPath}
                            onChange={(e) => setAppSubPath(e.target.value)}
                            placeholder="Path e.g. /blog (optional)"
                            className="px-3 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                          />
                          <button
                            type="submit"
                            className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs"
                          >
                            Deploy Application Now
                          </button>
                        </div>
                      )}
                    </form>
                  )}

                  {/* Installed Applications */}
                  {workspace.apps.length > 0 && (
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-sm">
                      <h2 className="text-sm font-extrabold">Deployed Instances ({workspace.apps.length})</h2>
                      <div className="space-y-2.5">
                        {workspace.apps.map((app) => (
                          <div
                            key={app.id}
                            className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70"
                          >
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-bold">{app.name}</span>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                                  {app.status} · v{app.version}
                                </span>
                              </div>
                              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                                https://{app.domain}
                                {app.path}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => copyValue(`app-${app.id}`, app.adminUrl)}
                                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-emerald-500/40"
                              >
                                Copy Admin URL
                              </button>
                              <button
                                type="button"
                                onClick={() => handleUninstallApp(app.id)}
                                className="p-2 rounded-lg text-rose-500 hover:bg-rose-500/10"
                                title="Uninstall"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* App Catalog Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {APP_CATALOG.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4 shadow-sm hover:border-emerald-500/40 transition-colors"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                              {item.category}
                            </span>
                            <span className="text-[10px] font-bold text-slate-400">v{item.version}</span>
                          </div>
                          <h3 className="text-base font-extrabold">{item.name}</h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{item.desc}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setInstallingAppId(item.id);
                            setAppTargetDomain(workspace.domains[0]?.domain || '');
                            setAppSubPath(item.defaultPath === '/' ? '' : item.defaultPath);
                          }}
                          className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950 font-bold text-xs hover:opacity-90 transition-opacity"
                        >
                          Install {item.name}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* DATABASES & PHP TAB */}
              {activeTab === 'databases' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-extrabold">Databases &amp; PHP Runtime</h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Provision MySQL 8.0 databases, copy PHP/PDO connection credentials, and switch PHP versions live.
                    </p>
                  </div>

                  {/* Create DB */}
                  <form
                    onSubmit={handleCreateDatabase}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-extrabold">Create New MySQL Database</h2>
                      <span className="text-xs font-semibold text-slate-400">
                        Used: {workspace.databases.length} / {settings.freeMysqlDatabases}
                      </span>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-3">
                      <input
                        type="text"
                        value={newDbSuffix}
                        onChange={(e) => setNewDbSuffix(e.target.value)}
                        placeholder="Database label (e.g. store, blog, api)"
                        className="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
                      />
                      <button
                        type="submit"
                        className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs"
                      >
                        Create MySQL DB
                      </button>
                    </div>
                  </form>

                  {/* Database List */}
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {workspace.databases.map((db) => (
                        <div
                          key={db.id}
                          className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                        >
                          <div className="space-y-1">
                            <p className="font-mono text-sm font-bold">{db.dbName}</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              Host: <span className="font-mono">{db.host}:3306</span> · User:{' '}
                              <span className="font-mono">{db.dbUser}</span> · Charset: utf8mb4 · {db.sizeMb} MB
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                copyValue(
                                  `db-${db.id}`,
                                  `DB_HOST=${db.host}\nDB_PORT=3306\nDB_DATABASE=${db.dbName}\nDB_USERNAME=${db.dbUser}`
                                )
                              }
                              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-emerald-500/40"
                            >
                              Copy .env Snippet
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteDatabase(db.id)}
                              className="p-2 rounded-xl text-rose-500 hover:bg-rose-500/10"
                              title="Delete Database"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* PHP Selector */}
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <h2 className="text-base font-extrabold">PHP Version Selector</h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Active runtime:{' '}
                          <span className="font-bold text-emerald-500">PHP {workspace.phpVersion}</span>
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {PHP_VERSIONS.map((ver) => (
                          <button
                            key={ver}
                            type="button"
                            onClick={() =>
                              persistWorkspace({ ...workspace, phpVersion: ver }, `Switched runtime to PHP ${ver}.`)
                            }
                            className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all ${
                              workspace.phpVersion === ver
                                ? 'bg-emerald-500 text-slate-950 border-emerald-500'
                                : 'border-slate-200 dark:border-slate-700 hover:border-emerald-500/40'
                            }`}
                          >
                            PHP {ver}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2">
                      {Object.entries(workspace.phpExtensions).map(([ext, enabled]) => (
                        <button
                          key={ext}
                          type="button"
                          onClick={() =>
                            persistWorkspace(
                              {
                                ...workspace,
                                phpExtensions: { ...workspace.phpExtensions, [ext]: !enabled },
                              },
                              `${ext} extension ${!enabled ? 'enabled' : 'disabled'}.`
                            )
                          }
                          className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition-all ${
                            enabled
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                              : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-400'
                          }`}
                        >
                          <span className="font-mono">{ext}</span>
                          <span>{enabled ? 'ON' : 'OFF'}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* PROPER FILE MANAGER TAB */}
              {activeTab === 'files' && (
                <div className="space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <h1 className="text-2xl font-extrabold">File Manager</h1>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Browse folders, upload code assets, create directories, edit files live, or connect over FTPS.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={uploadInputRef}
                        type="file"
                        onChange={handleUploadFile}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => uploadInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold hover:border-emerald-500/40"
                      >
                        <Upload className="w-3.5 h-3.5 text-sky-500" />
                        Upload
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCreateItemMode((prev) => (prev === 'folder' ? 'none' : 'folder'))
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold hover:border-emerald-500/40"
                      >
                        <FolderPlus className="w-3.5 h-3.5 text-amber-500" />
                        New Folder
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCreateItemMode((prev) => (prev === 'file' ? 'none' : 'file'))
                        }
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shadow-sm"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        New File
                      </button>
                    </div>
                  </div>

                  {/* Create File / Folder Inline Form */}
                  {createItemMode !== 'none' && (
                    <form
                      onSubmit={handleCreateItem}
                      className="rounded-2xl bg-white dark:bg-slate-900 border border-emerald-500/30 p-4 flex flex-col sm:flex-row gap-3 shadow-sm"
                    >
                      <input
                        type="text"
                        value={newItemName}
                        onChange={(e) => setNewItemName(e.target.value)}
                        placeholder={
                          createItemMode === 'folder'
                            ? `New folder inside ${currentDir} (e.g. images)`
                            : `New filename inside ${currentDir} (e.g. about.html)`
                        }
                        className="flex-1 px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs"
                        >
                          Create {createItemMode === 'folder' ? 'Folder' : 'File'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCreateItemMode('none');
                            setNewItemName('');
                          }}
                          className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {/* File Manager Window */}
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
                    {/* Path Breadcrumb & Search Toolbar */}
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-1.5 flex-wrap text-xs font-mono">
                        <button
                          type="button"
                          disabled={currentDir === '/htdocs'}
                          onClick={() => setCurrentDir(getParentPath(currentDir))}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40 font-sans font-semibold"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                          Up
                        </button>
                        {breadcrumbs.map((crumb, idx) => (
                          <React.Fragment key={crumb.path}>
                            <span className="text-slate-400">/</span>
                            <button
                              type="button"
                              onClick={() => setCurrentDir(crumb.path)}
                              className={`px-2 py-1 rounded-lg ${
                                idx === breadcrumbs.length - 1
                                  ? 'bg-emerald-500/15 text-emerald-500 font-bold'
                                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                              }`}
                            >
                              {crumb.label}
                            </button>
                          </React.Fragment>
                        ))}
                      </div>

                      <div className="relative w-full sm:w-56">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={fileSearch}
                          onChange={(e) => setFileSearch(e.target.value)}
                          placeholder="Filter current directory..."
                          className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                        />
                      </div>
                    </div>

                    {/* Directory Table */}
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50/40 dark:bg-slate-900">
                            <th className="py-3 px-4">Name</th>
                            <th className="py-3 px-3">Type</th>
                            <th className="py-3 px-3">Permissions</th>
                            <th className="py-3 px-3">Size</th>
                            <th className="py-3 px-4 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                          {directoryItems.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="py-10 text-center text-slate-400">
                                This directory is empty. Use New File, New Folder, or Upload above.
                              </td>
                            </tr>
                          ) : (
                            directoryItems.map((item) => {
                              const name = getBaseName(item.path);
                              const ext = item.isFolder ? 'Directory' : name.split('.').pop()?.toUpperCase() || 'FILE';
                              const isRenaming = renamingFileId === item.id;

                              return (
                                <tr
                                  key={item.id}
                                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                                >
                                  <td className="py-3 px-4 font-mono font-semibold">
                                    {isRenaming ? (
                                      <div className="flex items-center gap-2">
                                        <input
                                          type="text"
                                          value={renameDraft}
                                          onChange={(e) => setRenameDraft(e.target.value)}
                                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-950 border border-emerald-500 text-xs"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => handleConfirmRename(item)}
                                          className="px-2 py-1 rounded-lg bg-emerald-500 text-slate-950 font-sans font-bold text-[11px]"
                                        >
                                          Save
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setRenamingFileId(null)}
                                          className="text-slate-400 font-sans text-[11px]"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (item.isFolder) {
                                            setCurrentDir(item.path);
                                            setFileSearch('');
                                          } else {
                                            setEditingFileId(item.id);
                                          }
                                        }}
                                        className="flex items-center gap-2.5 text-left hover:text-emerald-500"
                                      >
                                        {item.isFolder ? (
                                          <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                                        ) : name.endsWith('.php') || name.endsWith('.css') || name.endsWith('.html') ? (
                                          <FileCode2 className="w-4 h-4 text-sky-500 shrink-0" />
                                        ) : (
                                          <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                                        )}
                                        <span>{name}</span>
                                      </button>
                                    )}
                                  </td>
                                  <td className="py-3 px-3 text-slate-500 dark:text-slate-400">{ext}</td>
                                  <td className="py-3 px-3 font-mono text-slate-500 dark:text-slate-400">
                                    {item.isFolder ? '0755' : '0644'}
                                  </td>
                                  <td className="py-3 px-3 text-slate-500 dark:text-slate-400">
                                    {item.isFolder ? '--' : formatBytes(item.sizeBytes)}
                                  </td>
                                  <td className="py-3 px-4">
                                    <div className="flex items-center justify-end gap-1.5">
                                      {item.isFolder ? (
                                        <button
                                          type="button"
                                          onClick={() => setCurrentDir(item.path)}
                                          className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-500/15 hover:text-emerald-500 font-semibold"
                                        >
                                          Open
                                        </button>
                                      ) : (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => setEditingFileId(item.id)}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold hover:bg-emerald-500/20"
                                          >
                                            <Code2 className="w-3.5 h-3.5" />
                                            Edit
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleDownloadFile(item)}
                                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                                            title="Download"
                                          >
                                            <Download className="w-3.5 h-3.5" />
                                          </button>
                                        </>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setRenamingFileId(item.id);
                                          setRenameDraft(name);
                                        }}
                                        className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                                        title="Rename"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteFile(item)}
                                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                                        title="Delete"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Integrated Code Editor Drawer (when a file is opened for editing) */}
                  {editingFile && (
                    <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-col gap-3 shadow-xl">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <FileCode2 className="w-4 h-4 text-emerald-400" />
                          <span className="font-mono text-xs font-bold text-emerald-400">{editingFile.path}</span>
                          <span className="text-[11px] text-slate-400">
                            ({formatBytes(new Blob([fileDraftContent]).size)})
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleSaveFile}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs"
                          >
                            <Save className="w-3.5 h-3.5" />
                            Save File
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingFileId(null)}
                            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800"
                            title="Close Editor"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <textarea
                        value={fileDraftContent}
                        onChange={(e) => setFileDraftContent(e.target.value)}
                        rows={14}
                        spellCheck={false}
                        className="w-full rounded-xl bg-slate-950 text-slate-100 font-mono text-xs p-4 border border-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 leading-relaxed"
                      />
                    </div>
                  )}

                  {/* Quick FTPS Strip */}
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="flex flex-wrap items-center gap-4">
                      <span>
                        <strong className="text-slate-400 uppercase text-[10px]">FTPS Host:</strong>{' '}
                        <span className="font-mono font-bold">{settings.ftpHost}:21</span>
                      </span>
                      <span>
                        <strong className="text-slate-400 uppercase text-[10px]">Username:</strong>{' '}
                        <span className="font-mono font-bold">{workspace.ftpUsername}</span>
                      </span>
                      <span>
                        <strong className="text-slate-400 uppercase text-[10px]">Protocol:</strong>{' '}
                        <span className="font-semibold text-emerald-500">Explicit TLS/FTPES</span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        copyValue('ftp-all', `Host: ${settings.ftpHost}\nPort: 21\nUser: ${workspace.ftpUsername}`)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-emerald-500/40 shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copy FTP Details
                    </button>
                  </div>
                </div>
              )}

              {/* PREMIUM SUPPORT TICKETS UI */}
              {activeTab === 'support' && (
                <div className="space-y-5">
                  {/* Top Header + New Ticket CTA */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h1 className="text-2xl font-extrabold flex items-center gap-2">
                        Support Center
                        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                          24/7 Live Desk
                        </span>
                      </h1>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Track active engineering threads, DNS reviews, SSL requests, and billing questions in real time.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowNewTicketModal(true)}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shadow-lg shadow-emerald-500/20"
                    >
                      <MessageSquarePlus className="w-4 h-4" />
                      New Support Ticket
                    </button>
                  </div>

                  {/* Support Summary Metric Cards */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                    {[
                      { label: 'Total Tickets', value: ticketCounts.total, accent: 'text-slate-900 dark:text-white' },
                      { label: 'Open Queue', value: ticketCounts.open, accent: 'text-amber-500' },
                      { label: 'In Progress', value: ticketCounts.inProgress, accent: 'text-sky-500' },
                      { label: 'Resolved', value: ticketCounts.resolved, accent: 'text-emerald-500' },
                    ].map((stat) => (
                      <div
                        key={stat.label}
                        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3.5 shadow-sm"
                      >
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{stat.label}</p>
                        <p className={`text-xl font-extrabold mt-1 ${stat.accent}`}>{stat.value}</p>
                      </div>
                    ))}
                  </div>

                  {/* 2-Pane Split Support Inbox & Live Thread */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[460px]">
                    {/* Left Pane: Inbox Filter & Ticket Cards */}
                    <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden shadow-sm">
                      <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={ticketSearch}
                            onChange={(e) => setTicketSearch(e.target.value)}
                            placeholder="Search by ticket ID, subject, or topic..."
                            className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                          />
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              { id: 'all', label: 'All' },
                              { id: 'open', label: 'Open' },
                              { id: 'in_progress', label: 'In Progress' },
                              { id: 'resolved', label: 'Resolved' },
                            ] as const
                          ).map((pill) => (
                            <button
                              key={pill.id}
                              type="button"
                              onClick={() => setTicketFilter(pill.id)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                                ticketFilter === pill.id
                                  ? 'bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white'
                              }`}
                            >
                              {pill.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredTickets.length === 0 ? (
                          <div className="p-8 text-center space-y-2.5">
                            <LifeBuoy className="w-8 h-8 text-emerald-500 mx-auto opacity-80" />
                            <p className="text-xs font-bold">No matching support tickets</p>
                            <p className="text-[11px] text-slate-400">
                              Click New Support Ticket above to reach our hosting team.
                            </p>
                          </div>
                        ) : (
                          filteredTickets.map((t) => {
                            const selected = activeTicket?.id === t.id;
                            const lastMsg = t.messages[t.messages.length - 1];
                            return (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => setActiveTicketId(t.id)}
                                className={`w-full text-left p-4 space-y-2 transition-colors border-l-4 ${
                                  selected
                                    ? 'bg-emerald-500/5 border-l-emerald-500'
                                    : 'border-l-transparent hover:bg-slate-50 dark:hover:bg-slate-800/40'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono text-[10px] font-bold text-slate-400">{t.id}</span>
                                  <span
                                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                                      t.status === 'resolved'
                                        ? 'bg-emerald-500/15 text-emerald-500'
                                        : t.status === 'in_progress'
                                        ? 'bg-sky-500/15 text-sky-500'
                                        : 'bg-amber-500/15 text-amber-500'
                                    }`}
                                  >
                                    {t.status.replace('_', ' ')}
                                  </span>
                                </div>
                                <p className="text-xs font-extrabold text-slate-900 dark:text-white line-clamp-1">
                                  {t.subject}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                                  {lastMsg ? lastMsg.text : 'No messages yet'}
                                </p>
                                <div className="flex items-center justify-between text-[10px] text-slate-400 pt-0.5">
                                  <span className="inline-flex items-center gap-1.5">
                                    <span
                                      className={`w-2 h-2 rounded-full ${
                                        t.priority === 'high'
                                          ? 'bg-rose-500'
                                          : t.priority === 'medium'
                                          ? 'bg-amber-500'
                                          : 'bg-emerald-500'
                                      }`}
                                    />
                                    {t.category}
                                  </span>
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="w-3 h-3" />
                                    {t.updatedAt}
                                  </span>
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* Right Pane: Conversation View */}
                    <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden shadow-sm">
                      {!activeTicket ? (
                        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
                          <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
                            <Sparkles className="w-6 h-6 text-emerald-500" />
                          </div>
                          <h3 className="text-base font-extrabold">Need Assistance With Your Hosting?</h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                            Open a priority ticket and get direct assistance for custom domains, SSL activation, WordPress setup, or plan upgrades.
                          </p>
                          <button
                            type="button"
                            onClick={() => setShowNewTicketModal(true)}
                            className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs"
                          >
                            Create Your First Ticket
                          </button>
                        </div>
                      ) : (
                        <>
                          {/* Conversation Header */}
                          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-mono text-[11px] font-bold text-emerald-500">
                                  #{activeTicket.id}
                                </span>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                  {activeTicket.category}
                                </span>
                                <span className="text-[10px] font-bold uppercase text-slate-400">
                                  Priority: {activeTicket.priority}
                                </span>
                              </div>
                              <h2 className="text-sm font-extrabold mt-1 truncate">{activeTicket.subject}</h2>
                            </div>
                            <span
                              className={`px-3 py-1 rounded-full text-[11px] font-bold uppercase ${
                                activeTicket.status === 'resolved'
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : activeTicket.status === 'in_progress'
                                  ? 'bg-sky-500/15 text-sky-500'
                                  : 'bg-amber-500/15 text-amber-500'
                              }`}
                            >
                              {activeTicket.status.replace('_', ' ')}
                            </span>
                          </div>

                          {/* Thread Messages */}
                          <div className="flex-1 overflow-y-auto p-5 space-y-4 max-h-[340px]">
                            {activeTicket.messages.map((msg, idx) => {
                              const isUser = msg.sender === 'user';
                              return (
                                <div
                                  key={`${activeTicket.id}-${idx}`}
                                  className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
                                >
                                  {!isUser && (
                                    <div className="w-8 h-8 rounded-full bg-indigo-600 text-white text-[10px] font-extrabold flex items-center justify-center shrink-0">
                                      SE
                                    </div>
                                  )}
                                  <div
                                    className={`max-w-[82%] rounded-2xl px-4 py-3 text-xs space-y-1 shadow-sm ${
                                      isUser
                                        ? 'bg-emerald-500 text-slate-950 font-medium rounded-tr-sm'
                                        : 'bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-tl-sm'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-4 text-[10px] font-bold opacity-75">
                                      <span>{isUser ? session.name : 'Hosting Engineer'}</span>
                                      <span>{msg.time}</span>
                                    </div>
                                    <p className="leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                                  </div>
                                  {isUser && (
                                    <div className="w-8 h-8 rounded-full bg-emerald-600 text-white text-[10px] font-extrabold flex items-center justify-center shrink-0">
                                      {(session.name || 'U').slice(0, 2).toUpperCase()}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {/* Reply Box + Quick Templates */}
                          <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 bg-slate-50/50 dark:bg-slate-950/30">
                            <div className="flex flex-wrap gap-1.5">
                              {[
                                'Please check DNS propagation status.',
                                'Can you re-verify my AutoSSL certificate?',
                                'Thanks, issue is resolved!',
                              ].map((snippet) => (
                                <button
                                  key={snippet}
                                  type="button"
                                  onClick={() => setTicketReplyText(snippet)}
                                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-500 hover:text-emerald-500 hover:border-emerald-500/40"
                                >
                                  + {snippet}
                                </button>
                              ))}
                            </div>
                            <form onSubmit={handleReplyTicket} className="flex gap-2">
                              <input
                                type="text"
                                value={ticketReplyText}
                                onChange={(e) => setTicketReplyText(e.target.value)}
                                placeholder="Write your message to our support team..."
                                className="flex-1 px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                              />
                              <button
                                type="submit"
                                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950 font-bold text-xs"
                              >
                                <Send className="w-3.5 h-3.5" />
                                Send
                              </button>
                            </form>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* NEW DEDICATED PLANS MENU TAB */}
              {activeTab === 'plans' && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h1 className="text-2xl font-extrabold flex items-center gap-2">
                        Hosting Plans &amp; Upgrades
                      </h1>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Compare Available Hosting Tiers and request an instant zero-downtime upgrade anytime.
                      </p>
                    </div>
                    <div className="inline-flex items-center p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setBillingCycle('monthly')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                          billingCycle === 'monthly'
                            ? 'bg-emerald-500 text-slate-950'
                            : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Monthly
                      </button>
                      <button
                        type="button"
                        onClick={() => setBillingCycle('yearly')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                          billingCycle === 'yearly'
                            ? 'bg-emerald-500 text-slate-950'
                            : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Yearly Save
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    {store.plans.map((plan) => {
                      const priceValue =
                        billingCycle === 'yearly' ? plan.yearlyMonthlyPrice : plan.monthlyPrice;
                      const isCurrent =
                        session.plan.toLowerCase() === plan.name.toLowerCase() ||
                        (plan.monthlyPrice === 0 && session.plan.toLowerCase().includes('free'));

                      return (
                        <div
                          key={plan.id}
                          className={`rounded-3xl p-6 border flex flex-col justify-between gap-5 shadow-sm transition-all ${
                            plan.popular
                              ? 'bg-gradient-to-b from-emerald-950/30 to-slate-900 border-emerald-500/50 shadow-emerald-500/10'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="space-y-4">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-base font-extrabold">{plan.name}</span>
                              {plan.badge && (
                                <span
                                  className={`text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full ${
                                    plan.popular
                                      ? 'bg-emerald-500 text-slate-950'
                                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300'
                                  }`}
                                >
                                  {plan.badge}
                                </span>
                              )}
                            </div>

                            <div>
                              <div className="flex items-baseline gap-1">
                                <span className="text-3xl font-extrabold text-emerald-500">
                                  {priceValue === 0 ? 'Free' : `$${priceValue.toFixed(2)}`}
                                </span>
                                {priceValue > 0 && (
                                  <span className="text-xs text-slate-400 font-semibold">/month</span>
                                )}
                              </div>
                              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{plan.tagline}</p>
                            </div>

                            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 p-3 grid grid-cols-2 gap-2 text-[11px]">
                              <div>
                                <p className="text-slate-400">Storage</p>
                                <p className="font-bold">{plan.diskQuota}</p>
                              </div>
                              <div>
                                <p className="text-slate-400">Databases</p>
                                <p className="font-bold">{plan.mysqlDatabases}</p>
                              </div>
                            </div>

                            <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
                              {plan.highlights.map((feat) => (
                                <li key={feat} className="flex items-start gap-2">
                                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                                  <span>{feat}</span>
                                </li>
                              ))}
                            </ul>
                          </div>

                          <button
                            type="button"
                            disabled={isCurrent}
                            onClick={() => {
                              setTicketCategory('Billing & Upgrade');
                              setTicketSubject(`Plan Upgrade Request: ${plan.name} (${billingCycle})`);
                              setTicketMessage(
                                `Hi team, please upgrade my account (${session.email}) to the ${plan.name} plan (${billingCycle} billing).`
                              );
                              setActiveTab('support');
                              setShowNewTicketModal(true);
                            }}
                            className={`w-full py-2.5 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-2 ${
                              isCurrent
                                ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 cursor-default'
                                : plan.popular
                                ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/20'
                                : 'border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10'
                            }`}
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            {isCurrent ? 'Current Active Plan' : `Upgrade to ${plan.name}`}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ACCOUNT & SECURITY TAB (without duplicated Hosting Tiers) */}
              {activeTab === 'account' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-extrabold">Account &amp; Security</h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Inspect your profile, verify security controls, and update your encrypted account password.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Profile Card */}
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-sm">
                      <h2 className="text-base font-extrabold flex items-center gap-2">
                        <UserCheck className="w-4 h-4 text-emerald-500" />
                        Client Profile &amp; Session
                      </h2>
                      <div className="space-y-2.5 text-xs">
                        <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                          <span className="text-slate-500">Account Holder</span>
                          <span className="font-bold">{session.name}</span>
                        </div>
                        <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                          <span className="text-slate-500">Email Address</span>
                          <span className="font-mono font-semibold">{session.email}</span>
                        </div>
                        <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                          <span className="text-slate-500">Primary Website</span>
                          {primaryDomain ? (
                            <span className="font-mono font-bold text-emerald-500">{primaryDomain}</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setActiveTab('domains')}
                              className="text-emerald-500 font-bold hover:underline"
                            >
                              Not created yet — Create now
                            </button>
                          )}
                        </div>
                        <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                          <span className="text-slate-500">Auth Method</span>
                          <span className="font-bold uppercase">{session.provider}</span>
                        </div>
                        <div className="flex justify-between py-2">
                          <span className="text-slate-500">Active Plan</span>
                          <button
                            type="button"
                            onClick={() => setActiveTab('plans')}
                            className="font-bold text-emerald-500 hover:underline"
                          >
                            {session.plan} (View Plans)
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={triggerSignOut}
                        disabled={signingOut}
                        className="w-full py-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 font-bold text-xs flex items-center justify-center gap-2"
                      >
                        <LogOut className="w-4 h-4" />
                        {signingOut ? 'Signing Out...' : 'Sign Out from All Sessions'}
                      </button>
                    </div>

                    {/* Change Password Form */}
                    <form
                      onSubmit={handleChangePassword}
                      className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3.5 shadow-sm"
                    >
                      <h2 className="text-base font-extrabold flex items-center gap-2">
                        <KeyRound className="w-4 h-4 text-amber-500" />
                        Update Account Password
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {session.provider === 'google'
                          ? 'Your account uses Google Sign-In. Set a direct backup password below if you also want email login.'
                          : 'Verify your current password to rotate your PBKDF2-SHA256 encrypted credential.'}
                      </p>
                      {session.provider !== 'google' && (
                        <input
                          type="password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          placeholder="Current password"
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                        />
                      )}
                      <input
                        type="password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="New password (min 8 chars)"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                      />
                      <input
                        type="password"
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        placeholder="Confirm new password"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={updatingPassword}
                        className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${updatingPassword ? 'animate-spin' : ''}`} />
                        {updatingPassword ? 'Updating Password...' : 'Save New Password'}
                      </button>
                    </form>
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
