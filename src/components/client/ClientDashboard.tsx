'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AppWindow,
  Check,
  CheckCircle2,
  ChevronRight,
  Code2,
  Copy,
  Cpu,
  CreditCard,
  Database,
  ExternalLink,
  FileCode2,
  FilePlus2,
  FolderOpen,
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
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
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
  | 'account';

interface ClientDashboardProps {
  session: ClientSession;
  onSignOut: () => Promise<void> | void;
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

function buildDefaultWorkspace(
  session: ClientSession,
  mysqlPrefix: string,
  defaultPhp: string
): ClientWorkspace {
  const safePrefix = sanitizeSlug(mysqlPrefix || 'fhh', 'fhh').slice(0, 8);
  const userSlug = sanitizeSlug(session.email.split('@')[0] || 'user', 'user').slice(0, 10);
  const primaryDomain = session.domain || `${userSlug}.freehostinghub.com`;
  const nowIso = new Date().toISOString();

  return {
    domains: [
      {
        id: 'dom-primary',
        domain: primaryDomain,
        type: 'primary',
        ssl: true,
        status: 'Active',
        rootPath: '/htdocs',
        createdAt: session.signedInAt || nowIso,
      },
    ],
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
        id: 'file-index',
        path: '/htdocs/index.php',
        sizeBytes: 428,
        updatedAt: nowIso,
        content: `<?php\n// Welcome to ${primaryDomain}\nheader('Content-Type: text/html; charset=UTF-8');\n?>\n<!DOCTYPE html>\n<html>\n  <head><title>${primaryDomain} — Live on Free Hosting Hub</title></head>\n  <body style="font-family:system-ui;padding:48px;background:#0f172a;color:#e2e8f0;">\n    <h1>${primaryDomain} is live!</h1>\n    <p>PHP Version: <?php echo phpversion(); ?></p>\n  </body>\n</html>\n`,
      },
      {
        id: 'file-htaccess',
        path: '/htdocs/.htaccess',
        sizeBytes: 186,
        updatedAt: nowIso,
        content: `RewriteEngine On\nRewriteCond %{HTTPS} !=on\nRewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]\nOptions -Indexes\n`,
      },
      {
        id: 'file-robots',
        path: '/htdocs/robots.txt',
        sizeBytes: 48,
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
    domains: Array.isArray(raw.domains) && raw.domains.length > 0 ? raw.domains : fallback.domains,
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

export default function ClientDashboard({ session, onSignOut }: ClientDashboardProps) {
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

  // App installer modal/form state
  const [installingAppId, setInstallingAppId] = useState<string | null>(null);
  const [appTargetDomain, setAppTargetDomain] = useState(session.domain);
  const [appSubPath, setAppSubPath] = useState('');

  // Database form state
  const [newDbSuffix, setNewDbSuffix] = useState('');

  // File manager state
  const [selectedFileId, setSelectedFileId] = useState<string>('file-index');
  const [fileDraftContent, setFileDraftContent] = useState<string>('');
  const [newFileName, setNewFileName] = useState('');
  const [showNewFileInput, setShowNewFileInput] = useState(false);

  // Support ticket state
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketCategory, setTicketCategory] = useState<AdminTicket['category']>('DNS & Domains');
  const [ticketPriority, setTicketPriority] = useState<AdminTicket['priority']>('medium');
  const [ticketMessage, setTicketMessage] = useState('');
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [ticketReplyText, setTicketReplyText] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);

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
        // Ignore storage read errors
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
        // Fallback to local state when static dev server has no /api worker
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

  const selectedFile = useMemo(
    () => workspace.files.find((f) => f.id === selectedFileId) || workspace.files[0] || null,
    [workspace.files, selectedFileId]
  );

  useEffect(() => {
    if (selectedFile) {
      setFileDraftContent(selectedFile.content);
    }
  }, [selectedFile]);

  const persistWorkspace = async (next: ClientWorkspace, successMessage?: string) => {
    const stamped: ClientWorkspace = { ...next, updatedAt: new Date().toISOString() };
    setWorkspace(stamped);
    setSyncState('saving');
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

    const newEntry: DomainEntry = {
      id: `dom-${Date.now()}`,
      domain: fullDomain,
      type: newDomainMode === 'subdomain' ? 'subdomain' : 'custom',
      ssl: newDomainMode === 'subdomain',
      status: newDomainMode === 'subdomain' ? 'Active' : 'Pending DNS',
      rootPath: `/htdocs/${fullDomain}`,
      createdAt: new Date().toISOString(),
    };

    setNewDomainInput('');
    await persistWorkspace(
      { ...workspace, domains: [...workspace.domains, newEntry] },
      `${fullDomain} added to your hosting account.`
    );
  };

  const handleToggleSsl = async (domainId: string) => {
    const updated = workspace.domains.map((d) =>
      d.id === domainId ? { ...d, ssl: !d.ssl } : d
    );
    await persistWorkspace({ ...workspace, domains: updated }, 'SSL certificate preference updated.');
  };

  const handleRemoveDomain = async (domainId: string) => {
    const target = workspace.domains.find((d) => d.id === domainId);
    if (!target || target.type === 'primary') return;
    await persistWorkspace(
      { ...workspace, domains: workspace.domains.filter((d) => d.id !== domainId) },
      `${target.domain} removed.`
    );
  };

  const handleDeployApp = async (e: React.FormEvent) => {
    e.preventDefault();
    const catalogItem = APP_CATALOG.find((a) => a.id === installingAppId);
    if (!catalogItem) return;

    const cleanPath = appSubPath.trim()
      ? `/${appSubPath.trim().replace(/^\/+|\/+$/g, '')}`
      : catalogItem.defaultPath;
    const domain = appTargetDomain || workspace.domains[0]?.domain || session.domain;

    const deployed: InstalledApp = {
      id: `app-${Date.now()}`,
      name: catalogItem.name,
      version: catalogItem.version,
      domain,
      path: cleanPath,
      adminUrl: `https://${domain}${cleanPath === '/' ? catalogItem.adminSuffix : `${cleanPath}/admin`}`,
      status: 'Running',
      installedAt: new Date().toISOString(),
    };

    setInstallingAppId(null);
    setAppSubPath('');
    await persistWorkspace(
      { ...workspace, apps: [deployed, ...workspace.apps] },
      `${catalogItem.name} deployed on ${domain}${cleanPath}.`
    );
  };

  const handleUninstallApp = async (appId: string) => {
    const target = workspace.apps.find((a) => a.id === appId);
    await persistWorkspace(
      { ...workspace, apps: workspace.apps.filter((a) => a.id !== appId) },
      target ? `${target.name} removed.` : 'Application removed.'
    );
  };

  const handleCreateDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    const maxDb = parseInt(String(settings.freeMysqlDatabases), 10) || 2;
    if (workspace.databases.length >= maxDb) {
      showToast(`Free plan limit reached (${maxDb} MySQL databases). Upgrade for unlimited DBs.`, 'err');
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

  const handleSaveFile = async () => {
    if (!selectedFile) return;
    const updatedFiles = workspace.files.map((f) =>
      f.id === selectedFile.id
        ? {
            ...f,
            content: fileDraftContent,
            sizeBytes: new Blob([fileDraftContent]).size,
            updatedAt: new Date().toISOString(),
          }
        : f
    );
    await persistWorkspace({ ...workspace, files: updatedFiles }, `Saved ${selectedFile.path}`);
  };

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newFileName.trim().replace(/^\/+/, '');
    if (!cleanName || cleanName.includes('..')) {
      showToast('Enter a valid filename like htdocs/about.html', 'err');
      return;
    }
    const normalizedPath = cleanName.startsWith('htdocs/') ? `/${cleanName}` : `/htdocs/${cleanName}`;
    if (workspace.files.some((f) => f.path.toLowerCase() === normalizedPath.toLowerCase())) {
      showToast('A file with that path already exists.', 'err');
      return;
    }

    const created: VirtualFile = {
      id: `file-${Date.now()}`,
      path: normalizedPath,
      sizeBytes: 32,
      updatedAt: new Date().toISOString(),
      content: `<!-- ${normalizedPath} -->\n<h1>Ready on ${session.domain}</h1>\n`,
    };
    setNewFileName('');
    setShowNewFileInput(false);
    setSelectedFileId(created.id);
    await persistWorkspace({ ...workspace, files: [...workspace.files, created] }, `Created ${normalizedPath}`);
  };

  const handleDeleteFile = async (fileId: string) => {
    if (workspace.files.length <= 1) {
      showToast('Cannot remove the last file in htdocs.', 'err');
      return;
    }
    const remaining = workspace.files.filter((f) => f.id !== fileId);
    setSelectedFileId(remaining[0].id);
    await persistWorkspace({ ...workspace, files: remaining }, 'File deleted.');
  };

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
        showToast('Support ticket submitted to engineering team.');
        setSubmittingTicket(false);
        return;
      }
      if (res.status >= 400 && data.error) {
        showToast(data.error, 'err');
        setSubmittingTicket(false);
        return;
      }
    } catch {
      // Fallback for offline/static preview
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
    setSubmittingTicket(false);
    showToast('Support ticket saved.');
  };

  const handleReplyTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicketId || !ticketReplyText.trim()) return;
    const text = ticketReplyText.trim();
    setTicketReplyText('');

    try {
      const res = await fetch('/api/client/tickets/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ticketId: activeTicketId, text }),
      });
      const data = await res.json();
      if (res.ok && data.ticket) {
        const next = tickets.map((t) => (t.id === activeTicketId ? (data.ticket as AdminTicket) : t));
        setTickets(next);
        localStorage.setItem(ticketsFallbackKey, JSON.stringify(next));
        showToast('Reply sent.');
        return;
      }
    } catch {
      // Fallback below
    }

    const next = tickets.map((t) =>
      t.id === activeTicketId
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
    showToast('Reply recorded.');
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

  const navItems: { id: DashboardTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: string }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'domains', label: 'Websites & Domains', icon: Globe, badge: String(workspace.domains.length) },
    { id: 'apps', label: '1-Click Apps', icon: AppWindow, badge: String(workspace.apps.length) },
    { id: 'databases', label: 'Databases & PHP', icon: Database, badge: `PHP ${workspace.phpVersion}` },
    { id: 'files', label: 'Files & FTP', icon: FolderOpen, badge: String(workspace.files.length) },
    {
      id: 'support',
      label: 'Support Tickets',
      icon: LifeBuoy,
      badge: tickets.length > 0 ? String(tickets.length) : undefined,
    },
    { id: 'account', label: 'Account & Security', icon: ShieldCheck },
  ];

  const activeTicket = tickets.find((t) => t.id === activeTicketId) || tickets[0] || null;
  const usedDiskMb = Math.round(
    24 +
      workspace.apps.length * 42 +
      workspace.databases.reduce((sum, d) => sum + (d.sizeMb || 0), 0) +
      workspace.files.length * 0.2
  );
  const diskPercent = Math.min(92, Math.max(2, Math.round((usedDiskMb / 5120) * 100)));

  const filteredQuickCommands = [
    { label: 'Add Custom Domain', tab: 'domains' as DashboardTab },
    { label: 'Install WordPress', tab: 'apps' as DashboardTab },
    { label: 'Create MySQL Database', tab: 'databases' as DashboardTab },
    { label: 'Switch PHP Version', tab: 'databases' as DashboardTab },
    { label: 'Edit index.php / .htaccess', tab: 'files' as DashboardTab },
    { label: 'Open Support Ticket', tab: 'support' as DashboardTab },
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

      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm lg:hidden"
        />
      )}

      {/* Left Sidebar */}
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

        {/* Account Summary Pill */}
        <div className="p-4 border-b border-slate-800/80">
          <div className="rounded-xl bg-slate-800/70 border border-slate-700/70 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-400">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                Active Hosting
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-400/20">
                {session.plan}
              </span>
            </div>
            <p className="text-xs font-bold text-white truncate mt-2">{session.domain}</p>
            <p className="text-[11px] text-slate-400 truncate">{session.email}</p>
          </div>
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
                      active ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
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
            <div className="relative hidden sm:block w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Jump to tool (WordPress, PHP, SSL...)"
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
            <span className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-xs font-bold text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5" />
              AutoSSL Verified
            </span>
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
              {/* OVERVIEW TAB */}
              {activeTab === 'overview' && (
                <div className="space-y-6">
                  {/* Hero Container Card */}
                  <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950 text-white p-6 sm:p-7 border border-slate-800 shadow-xl relative overflow-hidden">
                    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5 relative z-10">
                      <div className="space-y-2">
                        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 text-xs font-bold">
                          <Sparkles className="w-3.5 h-3.5" />
                          Container Online — 99.98% Uptime
                        </div>
                        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                          Welcome back, {session.name}
                        </h1>
                        <p className="text-sm text-slate-300 max-w-2xl">
                          Manage <span className="font-mono text-emerald-300">{session.domain}</span>, deploy 1-click apps, configure MySQL & PHP {workspace.phpVersion}, and upload files directly from your cloud panel.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2.5">
                        <button
                          type="button"
                          onClick={() => setActiveTab('apps')}
                          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shadow-lg shadow-emerald-500/25 transition-all"
                        >
                          <Rocket className="w-4 h-4" />
                          Install 1-Click App
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab('files')}
                          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white font-semibold text-xs transition-all"
                        >
                          <FolderOpen className="w-4 h-4" />
                          Open File Manager
                        </button>
                      </div>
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
                        {workspace.files.length * 140} <span className="text-xs font-medium text-slate-400">/ {settings.freeInodesLimit}</span>
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {Object.values(workspace.phpExtensions).filter(Boolean).length} extensions enabled
                      </p>
                    </div>

                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 shadow-sm">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <span className="flex items-center gap-1.5">
                          <Database className="w-4 h-4 text-amber-500" /> MySQL Databases
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {workspace.databases.length} / {settings.freeMysqlDatabases}
                        </span>
                      </div>
                      <p className="text-lg font-extrabold">{workspace.apps.length} Apps Active</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {workspace.domains.length} domain{workspace.domains.length > 1 ? 's' : ''} routed
                      </p>
                    </div>
                  </div>

                  {/* Quick Shortcuts + Server Details */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
                      <h2 className="text-base font-extrabold flex items-center gap-2">
                        <Terminal className="w-4 h-4 text-emerald-500" />
                        Hosting Control Shortcuts
                      </h2>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        {[
                          { label: 'Domains & SSL', sub: 'Manage DNS records', tab: 'domains' as DashboardTab, icon: Globe },
                          { label: 'WordPress & Apps', sub: '1-click deployment', tab: 'apps' as DashboardTab, icon: AppWindow },
                          { label: 'MySQL Databases', sub: 'Create & manage DBs', tab: 'databases' as DashboardTab, icon: Database },
                          { label: 'PHP Configuration', sub: `Active: PHP ${workspace.phpVersion}`, tab: 'databases' as DashboardTab, icon: Code2 },
                          { label: 'Cloud File Manager', sub: 'Edit htdocs live', tab: 'files' as DashboardTab, icon: FolderOpen },
                          { label: '24/7 Support Desk', sub: 'Open live ticket', tab: 'support' as DashboardTab, icon: LifeBuoy },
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

                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-3">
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
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <h1 className="text-2xl font-extrabold">Websites & Domains</h1>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Attach custom domains, claim free subdomains, and manage automatic Let&apos;s Encrypt SSL certificates.
                      </p>
                    </div>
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
                        Free Subdomain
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
                        Custom Domain (.com, .in, etc.)
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3">
                      <input
                        type="text"
                        value={newDomainInput}
                        onChange={(e) => setNewDomainInput(e.target.value)}
                        placeholder={newDomainMode === 'subdomain' ? 'myproject' : 'yourdomain.com'}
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
                        Add Website
                      </button>
                    </div>

                    {newDomainMode === 'custom' && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Point your domain&apos;s Nameservers to <span className="font-mono font-semibold">{settings.nameserver1}</span> & <span className="font-mono font-semibold">{settings.nameserver2}</span> (or A record <span className="font-mono font-semibold">{settings.sharedServerIp}</span>).
                      </p>
                    )}
                  </form>

                  {/* Connected Domains Table */}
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
                              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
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
                            {dom.type !== 'primary' && (
                              <button
                                type="button"
                                onClick={() => handleRemoveDomain(dom.id)}
                                className="p-2 rounded-xl border border-rose-500/30 text-rose-500 hover:bg-rose-500/10"
                                title="Remove domain"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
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
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <select
                          value={appTargetDomain}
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
                            setAppTargetDomain(workspace.domains[0]?.domain || session.domain);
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
                    <h1 className="text-2xl font-extrabold">Databases & PHP Runtime</h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Provision MySQL 8.0 databases and tune PHP version & runtime extensions without restarting containers.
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
                              Host: <span className="font-mono">{db.host}</span> · User: <span className="font-mono">{db.dbUser}</span> · {db.sizeMb} MB
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => copyValue(`db-${db.id}`, `${db.host} | DB: ${db.dbName} | User: ${db.dbUser}`)}
                              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-emerald-500/40"
                            >
                              Copy Connection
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
                          Active runtime: <span className="font-bold text-emerald-500">PHP {workspace.phpVersion}</span>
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

              {/* FILES & FTP TAB */}
              {activeTab === 'files' && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <h1 className="text-2xl font-extrabold">Cloud File Manager & FTP</h1>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Edit files directly in <span className="font-mono">/htdocs</span> or connect over FTPS using {settings.ftpHost}.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowNewFileInput((prev) => !prev)}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs"
                    >
                      <FilePlus2 className="w-4 h-4" />
                      New File
                    </button>
                  </div>

                  {showNewFileInput && (
                    <form
                      onSubmit={handleCreateFile}
                      className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row gap-3"
                    >
                      <input
                        type="text"
                        value={newFileName}
                        onChange={(e) => setNewFileName(e.target.value)}
                        placeholder="htdocs/contact.html"
                        className="flex-1 px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                      />
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs"
                      >
                        Create File
                      </button>
                    </form>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    {/* File List */}
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2 shadow-sm">
                      <p className="text-xs font-extrabold uppercase tracking-wider text-slate-400 px-1">
                        /htdocs Explorer
                      </p>
                      {workspace.files.map((file) => {
                        const active = selectedFile?.id === file.id;
                        return (
                          <div
                            key={file.id}
                            className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border cursor-pointer transition-all ${
                              active
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-300'
                                : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                            onClick={() => setSelectedFileId(file.id)}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <FileCode2 className="w-4 h-4 shrink-0" />
                              <div className="min-w-0">
                                <p className="font-mono text-xs font-semibold truncate">{file.path}</p>
                                <p className="text-[10px] text-slate-400">{file.sizeBytes} bytes</p>
                              </div>
                            </div>
                            {workspace.files.length > 1 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteFile(file.id);
                                }}
                                className="p-1 rounded-lg text-rose-500 hover:bg-rose-500/10"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}

                      <div className="pt-3 mt-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                        <p className="font-bold text-slate-700 dark:text-slate-300">FTPS Connection</p>
                        <p className="font-mono text-[11px] text-slate-500">Host: {settings.ftpHost} (Port 21)</p>
                        <p className="font-mono text-[11px] text-slate-500">User: {workspace.ftpUsername}</p>
                      </div>
                    </div>

                    {/* Code Editor */}
                    <div className="lg:col-span-2 rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-col gap-3 shadow-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-emerald-400">
                          {selectedFile?.path || '/htdocs/index.php'}
                        </span>
                        <button
                          type="button"
                          onClick={handleSaveFile}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs"
                        >
                          <Save className="w-3.5 h-3.5" />
                          Save File
                        </button>
                      </div>
                      <textarea
                        value={fileDraftContent}
                        onChange={(e) => setFileDraftContent(e.target.value)}
                        rows={15}
                        spellCheck={false}
                        className="w-full rounded-xl bg-slate-950 text-slate-100 font-mono text-xs p-4 border border-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 leading-relaxed"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* SUPPORT TICKETS TAB */}
              {activeTab === 'support' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-extrabold">24/7 Priority Support Desk</h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Submit technical inquiries directly to our infrastructure team and track real-time responses.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                    {/* New Ticket Form */}
                    <form
                      onSubmit={handleCreateTicket}
                      className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-sm h-fit"
                    >
                      <h2 className="text-sm font-extrabold flex items-center gap-2">
                        <MessageSquarePlus className="w-4 h-4 text-emerald-500" />
                        Open New Ticket
                      </h2>
                      <input
                        type="text"
                        value={ticketSubject}
                        onChange={(e) => setTicketSubject(e.target.value)}
                        placeholder="Short issue summary (e.g. Custom domain SSL pending)"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                      />
                      <div className="grid grid-cols-2 gap-2.5">
                        <select
                          value={ticketCategory}
                          onChange={(e) => setTicketCategory(e.target.value as AdminTicket['category'])}
                          className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                        >
                          <option value="DNS & Domains">DNS & Domains</option>
                          <option value="WordPress & PHP">WordPress & PHP</option>
                          <option value="Billing & Upgrade">Billing & Upgrade</option>
                          <option value="Abuse Report">Abuse Report</option>
                        </select>
                        <select
                          value={ticketPriority}
                          onChange={(e) => setTicketPriority(e.target.value as AdminTicket['priority'])}
                          className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                        >
                          <option value="low">Low Priority</option>
                          <option value="medium">Medium Priority</option>
                          <option value="high">High Priority</option>
                        </select>
                      </div>
                      <textarea
                        rows={4}
                        value={ticketMessage}
                        onChange={(e) => setTicketMessage(e.target.value)}
                        placeholder="Describe what you need help with..."
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={submittingTicket}
                        className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {submittingTicket ? 'Submitting...' : 'Submit Ticket'}
                      </button>
                    </form>

                    {/* Ticket Thread Viewer */}
                    <div className="lg:col-span-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-sm">
                      <div className="flex flex-wrap gap-2">
                        {tickets.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            No open support tickets yet. Use the form on the left if you need assistance.
                          </p>
                        ) : (
                          tickets.map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setActiveTicketId(t.id)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                                activeTicket?.id === t.id
                                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-300'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-500'
                              }`}
                            >
                              {t.id} · {t.subject.slice(0, 24)}
                            </button>
                          ))
                        )}
                      </div>

                      {activeTicket && (
                        <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <h3 className="text-sm font-extrabold">{activeTicket.subject}</h3>
                              <p className="text-[11px] text-slate-400">
                                {activeTicket.category} · Priority: {activeTicket.priority} · Updated {activeTicket.updatedAt}
                              </p>
                            </div>
                            <span className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase bg-emerald-500/15 text-emerald-500">
                              {activeTicket.status.replace('_', ' ')}
                            </span>
                          </div>

                          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                            {activeTicket.messages.map((msg, idx) => (
                              <div
                                key={`${activeTicket.id}-${idx}`}
                                className={`p-3 rounded-xl text-xs ${
                                  msg.sender === 'user'
                                    ? 'bg-emerald-500/10 border border-emerald-500/20 ml-6'
                                    : 'bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 mr-6'
                                }`}
                              >
                                <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 mb-1">
                                  <span>{msg.sender === 'user' ? 'You' : 'Support Engineer'}</span>
                                  <span>{msg.time}</span>
                                </div>
                                <p className="text-slate-800 dark:text-slate-200 leading-relaxed">{msg.text}</p>
                              </div>
                            ))}
                          </div>

                          <form onSubmit={handleReplyTicket} className="flex gap-2">
                            <input
                              type="text"
                              value={ticketReplyText}
                              onChange={(e) => setTicketReplyText(e.target.value)}
                              placeholder="Write a follow-up message..."
                              className="flex-1 px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                            />
                            <button
                              type="submit"
                              className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950 font-bold text-xs"
                            >
                              Reply
                            </button>
                          </form>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* ACCOUNT & SECURITY TAB */}
              {activeTab === 'account' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-2xl font-extrabold">Account, Security & Plan</h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Inspect your active profile, rotate your account password securely, or explore upgrade tiers.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Profile Card */}
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-sm">
                      <h2 className="text-base font-extrabold flex items-center gap-2">
                        <UserCheck className="w-4 h-4 text-emerald-500" />
                        Client Profile & Session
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
                          <span className="text-slate-500">Auth Method</span>
                          <span className="font-bold uppercase">{session.provider}</span>
                        </div>
                        <div className="flex justify-between py-2">
                          <span className="text-slate-500">Active Plan</span>
                          <span className="font-bold text-emerald-500">{session.plan}</span>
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

                  {/* Hosting Plans Comparison */}
                  <div className="space-y-3">
                    <h2 className="text-base font-extrabold flex items-center gap-2">
                      <CreditCard className="w-4 h-4 text-sky-500" />
                      Available Hosting Tiers
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {store.plans.map((plan) => (
                        <div
                          key={plan.id}
                          className={`rounded-2xl p-5 border space-y-3 ${
                            plan.popular
                              ? 'bg-emerald-950/20 border-emerald-500/40'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-sm font-extrabold">{plan.name}</h3>
                            <span className="text-xs font-extrabold text-emerald-500">
                              {plan.monthlyPrice === 0 ? 'Free' : `$${plan.monthlyPrice}/mo`}
                            </span>
                          </div>
                          <ul className="space-y-1.5 text-xs text-slate-500 dark:text-slate-400">
                            {plan.highlights.slice(0, 4).map((feat) => (
                              <li key={feat} className="flex items-center gap-1.5">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                                <span>{feat}</span>
                              </li>
                            ))}
                          </ul>
                          <button
                            type="button"
                            onClick={() => {
                              setTicketCategory('Billing & Upgrade');
                              setTicketSubject(`Plan inquiry: ${plan.name}`);
                              setTicketMessage(`Hi team, please help me review / upgrade to the ${plan.name} plan.`);
                              setActiveTab('support');
                            }}
                            className="w-full py-2 rounded-xl border border-emerald-500/30 text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                          >
                            {plan.name.toLowerCase().includes('free') ? 'Current Plan' : 'Request Upgrade'}
                          </button>
                        </div>
                      ))}
                    </div>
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
