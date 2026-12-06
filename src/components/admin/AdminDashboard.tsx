'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  Bell,
  BookOpen,
  CheckCircle2,
  Crown,
  Database,
  Download,
  Edit3,
  Eye,
  Globe,
  HardDrive,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Save,
  Search,
  Server,
  Settings,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { Logo } from '@/components/Logo';
import { useTheme } from '@/components/ThemeProvider';
import { AdminCharts, AdminDonutBreakdown } from './AdminCharts';
import { AdminLoginScreen } from './AdminLoginScreen';
import { TinyMceEditor } from './TinyMceEditor';
import AdminHostingPanel from './AdminHostingPanel';
import AdminStaticSitesPanel, { AdminStaticSitesIcon } from './AdminStaticSitesPanel';
import AdminServersPanel, { AdminServersIcon } from './AdminServersPanel';
import AdminPhpSitesPanel, { AdminPhpSitesIcon } from './AdminPhpSitesPanel';
import AdminBlogSeoPanel from './AdminBlogSeoPanel';
import AdminPaymentsPanel, { AdminOrdersIcon, AdminPaymentsIcon } from './AdminPaymentsPanel';
import AdminLoginHistoryPanel, { AdminLoginHistoryIcon } from './AdminLoginHistoryPanel';
import AdminMalwarePanel, { AdminMalwareIcon } from './AdminMalwarePanel';
import AdminTrafficPanel, { AdminTrafficIcon } from './AdminTrafficPanel';
import AdminActivityPanel, { AdminActivityIcon } from './AdminActivityPanel';
import AdminBackupsPanel, { AdminBackupsIcon } from './AdminBackupsPanel';
import AdminOverviewPanel from './AdminOverviewPanel';
import AdminSecurityPanel, { AdminSecurityIcon } from './AdminSecurityPanel';
import AdminUserDetailPanel from './AdminUserDetailPanel';
import { DomainsSslPanel } from './DomainsSslPanel';
import { SupportDeskPanel } from './SupportDeskPanel';
import { AdminSettingsPanel } from './AdminSettingsPanel';
import {
  AccountStatus,
  AdminDomain,
  AdminTicket,
  AdminUser,
  initialClusters,
  initialDomains,
  initialTickets,
  initialUsers,
  PlanTier,
  ServerCluster,
} from './adminData';
import {
  ManagedBlogPost,
  ManagedPlan,
  resetSiteStore,
  sanitizeBlogHtml,
  syncAdminStoreToD1,
  useSiteStore,
} from '@/lib/siteStore';

// Demo records shipped in adminData.ts are never shown or saved: the console uses real D1 data only.
const DEMO_USER_KEYS = new Set(initialUsers.map((u) => `${u.id}|${u.email.toLowerCase()}`));
const withoutDemoUsers = (list: AdminUser[]) =>
  list.filter((u) => !DEMO_USER_KEYS.has(`${u.id}|${String(u.email || '').toLowerCase()}`));
const DEMO_DOMAIN_KEYS = new Set(initialDomains.map((d) => `${d.id}|${d.domain}`));
const withoutDemoDomains = (list: AdminDomain[]) => list.filter((d) => !DEMO_DOMAIN_KEYS.has(`${d.id}|${d.domain}`));
const DEMO_TICKET_KEYS = new Set(initialTickets.map((t) => `${t.id}|${t.subject}`));
const withoutDemoTickets = (list: AdminTicket[]) => list.filter((t) => !DEMO_TICKET_KEYS.has(`${t.id}|${t.subject}`));
const DEMO_CLUSTER_KEYS = new Set(initialClusters.map((c) => `${c.id}|${c.name}`));
const withoutDemoClusters = (list: ServerCluster[]) => list.filter((c) => !DEMO_CLUSTER_KEYS.has(`${c.id}|${c.name}`));
const DEMO_AUDIT_IDS = new Set(['log-1', 'log-2', 'log-3']);

/** Registration date + time in Indian Standard Time, e.g. "2 Dec 2026, 6:08 pm IST". */
function formatRegisteredAt(u: AdminUser): string {
  const raw = u.registeredAt || u.joinedAt;
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  if (!u.registeredAt && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  }
  return `${d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  })} IST`;
}

/** Google profile photo for Google sign-in users, otherwise the name's initials. */
function UserAvatar({ user }: { user: AdminUser }) {
  const [broken, setBroken] = useState(false);
  const initials =
    String(user.name || user.email || '?')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?';
  if (user.avatarUrl && !broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={user.avatarUrl}
        alt={user.name}
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="w-9 h-9 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
      />
    );
  }
  return (
    <span className="w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-xs font-bold">
      {initials}
    </span>
  );
}

type AdminTab = 'overview' | 'users' | 'hosting' | 'domains' | 'plans' | 'tickets' | 'blogs' | 'settings';
const ADMIN_STATIC_SITES_TAB = 'staticSites' as string as AdminTab;
const ADMIN_SERVERS_TAB = 'servers' as string as AdminTab;
const ADMIN_PHP_TAB = 'phpSites' as string as AdminTab;
const ADMIN_PAYMENTS_TAB = 'payments' as string as AdminTab;
const ADMIN_ORDERS_TAB = 'billingOrders' as string as AdminTab;
const ADMIN_LOGINS_TAB = 'loginHistory' as string as AdminTab;
const ADMIN_MALWARE_TAB = 'malwareScanner' as string as AdminTab;
const ADMIN_TRAFFIC_TAB = 'websiteTraffic' as string as AdminTab;
const ADMIN_ACTIVITY_TAB = 'userActivity' as string as AdminTab;
const ADMIN_BACKUPS_TAB = 'websiteBackups' as string as AdminTab;
const ADMIN_SECURITY_TAB = 'securityBots' as string as AdminTab;
/** The old Overview used sample charts; AdminOverviewPanel shows real numbers. */
const SHOW_LEGACY_ADMIN_OVERVIEW = false;

/** Readable URL for each admin section on the setup host: /<slug> (Overview = plain /). */
const ADMIN_TAB_SLUGS: Record<string, string> = {
  overview: '',
  users: 'users',
  hosting: 'hosting-accounts',
  staticSites: 'static-websites',
  servers: 'servers',
  phpSites: 'php-websites',
  payments: 'payments',
  billingOrders: 'orders',
  loginHistory: 'login-history',
  malwareScanner: 'malware-scanner',
  websiteTraffic: 'website-traffic',
  userActivity: 'user-activity',
  websiteBackups: 'backups',
  securityBots: 'security-bots',
  domains: 'domains',
  plans: 'plans',
  tickets: 'support',
  blogs: 'blogs',
  settings: 'settings',
};

const ADMIN_TAB_FROM_SLUG: Record<string, AdminTab> = Object.fromEntries(
  Object.entries(ADMIN_TAB_SLUGS)
    .filter(([, slug]) => slug)
    .map(([id, slug]) => [slug, id as string as AdminTab]),
);

const GRADIENT_OPTIONS = [
  { label: 'Indigo → Cyan', value: 'from-indigo-600 via-blue-600 to-cyan-500' },
  { label: 'Emerald → Teal', value: 'from-emerald-600 via-teal-600 to-cyan-500' },
  { label: 'Amber → Rose', value: 'from-amber-500 via-orange-600 to-rose-600' },
  { label: 'Purple → Blue', value: 'from-purple-600 via-indigo-600 to-blue-600' },
  { label: 'Rose → Indigo', value: 'from-rose-600 via-pink-600 to-indigo-600' },
];

export function AdminDashboard() {
  const { theme, toggleTheme } = useTheme();
  const { store, updateStore, mounted, dbConnected } = useSiteStore();

  const [unlocked, setUnlocked] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [edgeConfigured, setEdgeConfigured] = useState(true);
  const [d1Ready, setD1Ready] = useState(false);
  const [emailProviderReady, setEmailProviderReady] = useState(false);
  const [adminName, setAdminName] = useState('Super Admin');
  const [adminEmailInput, setAdminEmailInput] = useState('admin@freehostinghub.com');

  const [tab, setTab] = useState<AdminTab>('overview');
  // Keep the address bar in sync with the open admin section (refresh, share and Back/Forward all work).
  const adminTabUrlSkipFirst = React.useRef(true);
  useEffect(() => {
    const applyTabFromUrl = () => {
      const pathSlug = (window.location.pathname.match(/^\/([a-z-]+)\/?$/) || [])[1] || '';
      const legacySlug = new URLSearchParams(window.location.search).get('tab') || '';
      const tabFromUrl = ADMIN_TAB_FROM_SLUG[pathSlug || legacySlug] || 'overview';
      setTab(tabFromUrl);
      return tabFromUrl;
    };
    const initialTab = applyTabFromUrl();
    // Old ?tab= links: switch to the clean address without adding a history entry.
    if (new URLSearchParams(window.location.search).has('tab')) {
      const url = new URL(window.location.href);
      url.searchParams.delete('tab');
      const slug = ADMIN_TAB_SLUGS[initialTab] || '';
      window.history.replaceState(window.history.state, '', `/${slug}${url.search}${url.hash}`);
    }
    window.addEventListener('popstate', applyTabFromUrl);
    return () => window.removeEventListener('popstate', applyTabFromUrl);
  }, []);
  useEffect(() => {
    if (adminTabUrlSkipFirst.current) {
      adminTabUrlSkipFirst.current = false;
      return;
    }
    const url = new URL(window.location.href);
    const slug = ADMIN_TAB_SLUGS[tab] || '';
    url.searchParams.delete('tab');
    const next = `/${slug}${url.search}${url.hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.pushState(window.history.state, '', next);
    }
  }, [tab]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [showNotifs, setShowNotifs] = useState(false);

  // Users & Accounts state
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [userFilter, setUserFilter] = useState<'all' | AccountStatus>('all');
  const [planFilter, setPlanFilter] = useState<'all' | PlanTier>('all');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const [viewingUser, setViewingUser] = useState<AdminUser | null>(null);
  const [newUserForm, setNewUserForm] = useState({
    name: '',
    email: '',
    domain: '',
    plan: 'Free Forever' as PlanTier,
    country: 'India',
  });

  // Domains & Clusters & Tickets
  const [domains, setDomains] = useState<AdminDomain[]>([]);
  const [clusters, setClusters] = useState<ServerCluster[]>([]);
  const [tickets, setTickets] = useState<AdminTicket[]>([]);
  const [auditLogs, setAuditLogs] = useState<{ id: string; action: string; time: string }[]>([]);

  // Blog TinyMCE Editor state
  const [editingBlog, setEditingBlog] = useState<ManagedBlogPost | null>(null);
  const [previewBlogHtml, setPreviewBlogHtml] = useState(false);

  // Local editable copies for Plans & Settings synced to live siteStore
  const [draftPlans, setDraftPlans] = useState<ManagedPlan[]>(store.plans);
  const [draftSettings, setDraftSettings] = useState(store.settings);

  useEffect(() => {
    setDraftPlans(store.plans);
    setDraftSettings(store.settings);
  }, [store.plans, store.settings]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/admin/session', {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        if (res.ok && active) {
          const data = (await res.json()) as {
            authenticated?: boolean;
            configured?: boolean;
            dbConnected?: boolean;
            emailProviderReady?: boolean;
            admin?: { name?: string; email?: string };
          };
          setEdgeConfigured(data.configured !== false);
          if (data.dbConnected) setD1Ready(true);
          if (data.emailProviderReady) setEmailProviderReady(true);
          if (data.authenticated && data.admin?.email) {
            setAdminEmailInput(data.admin.email);
            if (data.admin.name) setAdminName(data.admin.name);
            setUnlocked(true);
          }
        }
      } catch {
        // Ignore network errors and stay locked
      } finally {
        if (active) setAuthChecked(true);
      }
    })();

    try {
      const savedUsers = localStorage.getItem('fhh_admin_users');
      if (savedUsers) {
        const parsedUsers = JSON.parse(savedUsers);
        if (Array.isArray(parsedUsers)) setUsers(withoutDemoUsers(parsedUsers));
      }
    } catch {
      // Ignore storage errors
    }
    return () => {
      active = false;
    };
  }, []);

  // Hydrate operational tables (Users, Domains, Clusters, Tickets) from Cloudflare D1 when unlocked
  useEffect(() => {
    if (!unlocked) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/admin/ops', { cache: 'no-store', credentials: 'same-origin' });
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          dbConnected?: boolean;
          users?: AdminUser[] | null;
          registeredSignups?: AdminUser[];
          domains?: AdminDomain[] | null;
          clusters?: ServerCluster[] | null;
          tickets?: AdminTicket[] | null;
          auditLogs?: { id: string; action: string; time: string }[] | null;
        };
        if (data.dbConnected) setD1Ready(true);
        if (Array.isArray(data.users) || (Array.isArray(data.registeredSignups) && data.registeredSignups.length > 0)) {
          const base = withoutDemoUsers(Array.isArray(data.users) ? data.users : []);
          const seen = new Set(base.map((u) => u.email.toLowerCase()));
          const extra = (data.registeredSignups || []).filter((u) => !seen.has(u.email.toLowerCase()));
          setUsers([...extra, ...base]);
        }
        if (Array.isArray(data.domains)) setDomains(withoutDemoDomains(data.domains));
        if (Array.isArray(data.clusters)) setClusters(withoutDemoClusters(data.clusters));
        if (Array.isArray(data.tickets)) setTickets(withoutDemoTickets(data.tickets));
        if (Array.isArray(data.auditLogs)) setAuditLogs(data.auditLogs.filter((l) => !DEMO_AUDIT_IDS.has(l.id)));
      } catch {
        // Keep local defaults cleanly
      }
    })();
    return () => {
      active = false;
    };
  }, [unlocked]);

  const notify = (msg: string) => {
    setToast(msg);
    setAuditLogs((prev) => {
      const next = [{ id: `log-${Date.now()}`, action: msg, time: 'Just now' }, ...prev].slice(0, 8);
      void syncAdminStoreToD1('auditLogs', next);
      return next;
    });
    setTimeout(() => setToast(null), 3200);
  };

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      const statusOk = userFilter === 'all' || u.status === userFilter;
      const planOk = planFilter === 'all' || u.plan === planFilter;
      const qOk =
        !q ||
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.domain.toLowerCase().includes(q) ||
        u.country.toLowerCase().includes(q);
      return statusOk && planOk && qOk;
    });
  }, [users, userFilter, planFilter, search]);

  const openTicketsCount = tickets.filter((t) => t.status !== 'resolved').length;
  const activeUsersCount = users.filter((u) => u.status === 'active').length;

  const freeUsersCount = users.filter((u) => u.plan === 'Free Forever').length;
  const superUsersCount = users.filter((u) => u.plan === 'Super Cloud').length;
  const businessUsersCount = users.filter((u) => u.plan === 'Business Turbo').length;

  const updateUsers = (next: AdminUser[]) => {
    setUsers(next);
    try {
      localStorage.setItem('fhh_admin_users', JSON.stringify(next));
    } catch {
      // Ignore
    }
    void syncAdminStoreToD1('users', next);
  };

  const updateDomains: React.Dispatch<React.SetStateAction<AdminDomain[]>> = (updater) => {
    setDomains((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      void syncAdminStoreToD1('domains', next);
      return next;
    });
  };

  const updateTickets: React.Dispatch<React.SetStateAction<AdminTicket[]>> = (updater) => {
    setTickets((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      void syncAdminStoreToD1('tickets', next);
      return next;
    });
  };

  const handleAddUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserForm.name.trim() || !newUserForm.email.includes('@')) return;
    const created: AdminUser = {
      id: `usr-${Math.floor(200 + Math.random() * 800)}`,
      name: newUserForm.name.trim(),
      email: newUserForm.email.trim(),
      domain:
        newUserForm.domain.trim() ||
        `${newUserForm.name.toLowerCase().replace(/[^a-z0-9]/g, '')}.freehostinghub.org`,
      plan: newUserForm.plan,
      status: 'active',
      diskUsedMb: 18,
      diskQuotaMb: newUserForm.plan === 'Free Forever' ? 5120 : newUserForm.plan === 'Super Cloud' ? 51200 : 102400,
      bandwidthGb: 0.2,
      country: newUserForm.country || 'Global',
      joinedAt: new Date().toISOString().slice(0, 10),
      registeredAt: new Date().toISOString(),
    };
    updateUsers([created, ...users]);
    setNewUserForm({ name: '', email: '', domain: '', plan: 'Free Forever', country: 'India' });
    setShowAddUserModal(false);
    notify(`Provisioned hosting account for ${created.name}`);
  };

  const handleSaveEditedUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    updateUsers(users.map((u) => (u.id === editingUser.id ? editingUser : u)));
    setEditingUser(null);
    notify(`Updated customer account ${editingUser.name}`);
  };

  const handleBulkAction = (action: 'active' | 'suspended' | 'delete') => {
    if (selectedUserIds.length === 0) return;
    if (action === 'delete') {
      updateUsers(users.filter((u) => !selectedUserIds.includes(u.id)));
      notify(`Deleted ${selectedUserIds.length} selected accounts.`);
    } else {
      updateUsers(users.map((u) => (selectedUserIds.includes(u.id) ? { ...u, status: action } : u)));
      notify(`Updated ${selectedUserIds.length} accounts to ${action}.`);
    }
    setSelectedUserIds([]);
  };

  const handleExportCsv = () => {
    const header = 'ID,Name,Email,Domain,Plan,Status,DiskUsedMB,BandwidthGB,Country,Joined,RegisteredAt\n';
    const rows = users
      .map(
        (u) =>
          `${u.id},"${u.name}",${u.email},${u.domain},${u.plan},${u.status},${u.diskUsedMb},${u.bandwidthGb},"${u.country}",${u.joinedAt},"${formatRegisteredAt(u)}"`
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'free-hosting-hub-users.csv';
    a.click();
    URL.revokeObjectURL(url);
    notify('Exported users & accounts CSV report.');
  };

  const toSlug = (text: string) =>
    text
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

  const openNewBlogComposer = () => {
    setPreviewBlogHtml(false);
    setEditingBlog({
      id: `post-${Date.now()}`,
      slug: '',
      category: 'Getting Started',
      title: '',
      readTime: '4 min read',
      author: adminName || 'Free Hosting Hub Team',
      publishedAt: new Date().toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }),
      status: 'published',
      views: 0,
      gradient: GRADIENT_OPTIONS[0].value,
      summary: '',
      contentHtml:
        '<h2>Introduction</h2><p>Start writing your hosting guide or tutorial here using TinyMCE rich formatting, code blocks, lists, and links.</p><h3>Key Steps</h3><ul><li>Step 1: Prepare your domain and hosting account</li><li>Step 2: Configure DNS and SSL</li></ul>',
    });
  };

  const handleSaveBlog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBlog || !editingBlog.title.trim()) return;
    const computedSlug =
      editingBlog.slug.trim() ||
      editingBlog.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');

    const finalized: ManagedBlogPost = {
      ...editingBlog,
      title: editingBlog.title.trim(),
      slug: computedSlug || `post-${Date.now()}`,
      summary:
        editingBlog.summary.trim() ||
        editingBlog.contentHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140),
    };

    updateStore((prev) => {
      const exists = prev.blogs.some((b) => b.id === finalized.id);
      const nextBlogs = exists
        ? prev.blogs.map((b) => (b.id === finalized.id ? finalized : b))
        : [finalized, ...prev.blogs];
      void syncAdminStoreToD1('blogs', nextBlogs);
      return {
        ...prev,
        blogs: nextBlogs,
      };
    });

    setEditingBlog(null);
    notify(`Saved "${finalized.title}" — live on /blogs/!`);
  };

  const handleSavePlan = (planId: string) => {
    const target = draftPlans.find((p) => p.id === planId);
    if (!target) return;
    updateStore((prev) => {
      const nextPlans = prev.plans.map((p) => (p.id === planId ? target : p));
      void syncAdminStoreToD1('plans', nextPlans);
      return {
        ...prev,
        plans: nextPlans,
      };
    });
    notify(`Saved ${target.name} — synced live to Home & Pricing pages!`);
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    updateStore((prev) => ({
      ...prev,
      settings: draftSettings,
    }));
    void syncAdminStoreToD1('settings', draftSettings);
    notify('Global settings saved — synced live across the main site!');
  };

  const handleResetDemo = () => {
    // This permanently deletes all saved settings, plans and blog posts from the database.
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        'Reset will permanently DELETE all saved settings, plans and blog posts from the database. This cannot be undone. Continue?'
      )
    ) {
      return;
    }
    const fresh = resetSiteStore();
    setDraftPlans(fresh.plans);
    setDraftSettings(fresh.settings);
    setUsers([]);
    setDomains([]);
    setClusters([]);
    setTickets([]);
    void syncAdminStoreToD1('reset');
    try {
      localStorage.removeItem('fhh_admin_users');
    } catch {
      // Ignore
    }
    notify('All Admin & Live Site overrides reset to defaults.');
  };

  const navGroups: {
    group: string;
    items: { id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: string | number }[];
  }[] = [
    {
      group: 'Core',
      items: [
        { id: 'overview', label: 'Overview', icon: LayoutDashboard },
        { id: 'users', label: 'Users & Accounts', icon: Users, badge: users.length },
        { id: ADMIN_LOGINS_TAB, label: 'Login History', icon: AdminLoginHistoryIcon },
        { id: ADMIN_ACTIVITY_TAB, label: 'User Activity', icon: AdminActivityIcon },
        { id: ADMIN_TRAFFIC_TAB, label: 'Website Traffic', icon: AdminTrafficIcon },
        { id: 'hosting', label: 'Hosting Accounts', icon: Server },
        { id: ADMIN_STATIC_SITES_TAB, label: 'Static Websites', icon: AdminStaticSitesIcon },
        { id: ADMIN_SERVERS_TAB, label: 'Servers', icon: AdminServersIcon },
        { id: ADMIN_MALWARE_TAB, label: 'Malware Scanner', icon: AdminMalwareIcon },
        { id: ADMIN_BACKUPS_TAB, label: 'Backups', icon: AdminBackupsIcon },
        { id: ADMIN_SECURITY_TAB, label: 'Security & Bots', icon: AdminSecurityIcon },
        { id: ADMIN_PHP_TAB, label: 'PHP Websites', icon: AdminPhpSitesIcon },
        { id: ADMIN_PAYMENTS_TAB, label: 'Payment Methods', icon: AdminPaymentsIcon },
        { id: ADMIN_ORDERS_TAB, label: 'Orders & Subscriptions', icon: AdminOrdersIcon },
        { id: 'domains', label: 'Domains & SSL', icon: Globe, badge: domains.length },
      ],
    },
    {
      group: 'Operations',
      items: [
        { id: 'plans', label: 'Plans & Quotas', icon: Crown },
        { id: 'tickets', label: 'Support Desk', icon: MessageSquare, badge: openTicketsCount || undefined },
      ],
    },
    {
      group: 'Content & System',
      items: [
        { id: 'blogs', label: 'Blogs CMS', icon: BookOpen, badge: store.blogs.length },
        { id: 'settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  const allNavItems = navGroups.flatMap((g) => g.items);

  const statusBadge = (status: AccountStatus) => {
    if (status === 'active') return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400';
    if (status === 'pending') return 'bg-amber-500/15 text-amber-600 dark:text-amber-400';
    return 'bg-rose-500/15 text-rose-600 dark:text-rose-400';
  };

  if (!mounted || !authChecked) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950">
        <div className="text-sm font-semibold text-slate-400 animate-pulse">Verifying Cloudflare Admin Session...</div>
      </div>
    );
  }

  const handleUnlock = (info: { name: string; email: string }) => {
    setAdminName(info.name);
    setAdminEmailInput(info.email);
    setUnlocked(true);
  };

  const handleLockConsole = async () => {
    setUnlocked(false);
    setMobileMenuOpen(false);
    try {
      await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {
      // Ignore network errors
    }
    try {
      localStorage.removeItem('fhh_admin_session');
      sessionStorage.removeItem('fhh_admin_session');
      localStorage.removeItem('fhh_admin_unlocked');
    } catch {
      // Ignore storage errors
    }
  };

  if (!unlocked) {
    return <AdminLoginScreen configured={edgeConfigured} onUnlock={handleUnlock} />;
  }

  return (
    <div className="fixed inset-0 z-50 flex bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* PROPER FULL-HEIGHT DESKTOP SIDEBAR */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 h-full bg-slate-950 text-slate-200 border-r border-slate-800/90 transition-all duration-200 ${
          sidebarCollapsed ? 'w-20' : 'w-[272px]'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-800/80 shrink-0">
          {sidebarCollapsed ? (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              title="Expand sidebar"
              className="mx-auto w-10 h-10 rounded-xl bg-indigo-600 text-white font-black text-sm flex items-center justify-center shadow-lg shadow-indigo-600/25"
            >
              F
            </button>
          ) : (
            <Link href="/" className="flex items-center gap-2 min-w-0">
              <Logo />
              <span className="px-2 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-400/30 text-[10px] font-bold uppercase tracking-wider text-indigo-300 shrink-0">
                Admin
              </span>
            </Link>
          )}
        </div>

        <div className="flex-1 overflow-y-auto py-5 px-3 space-y-6">
          {navGroups.map((grp) => (
            <div key={grp.group} className="space-y-1.5">
              {!sidebarCollapsed && (
                <p className="px-3 text-[10px] font-bold uppercase tracking-widest text-slate-500">{grp.group}</p>
              )}
              <nav className="space-y-1" aria-label={`${grp.group} navigation`}>
                {grp.items.map((item) => {
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setTab(item.id);
                        setEditingBlog(null);
                      }}
                      title={sidebarCollapsed ? item.label : undefined}
                      className={`group relative w-full flex items-center ${
                        sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3.5'
                      } py-2.5 rounded-xl text-sm font-semibold transition-all ${
                        active
                          ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-lg shadow-indigo-600/25'
                          : 'text-slate-400 hover:text-white hover:bg-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <item.icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-slate-400 group-hover:text-cyan-400'}`} />
                        {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                      </span>
                      {!sidebarCollapsed && item.badge !== undefined && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            active ? 'bg-white/20 text-white' : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>
          ))}
        </div>

        <div className="p-3 border-t border-slate-800/80 space-y-2 shrink-0 bg-slate-950/90">
          {!sidebarCollapsed && (
            <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 text-white font-extrabold text-xs flex items-center justify-center shrink-0">
                SA
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-white truncate">{adminName}</p>
                <p className="text-[11px] text-slate-400 truncate">{adminEmailInput}</p>
              </div>
            </div>
          )}

          <div className={`grid gap-1.5 ${sidebarCollapsed ? 'grid-cols-1' : 'grid-cols-2'}`}>
            <Link
              href="/"
              title="Open Live Website"
              className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 hover:text-white transition"
            >
              <ArrowUpRight className="w-3.5 h-3.5 text-cyan-400" />
              {!sidebarCollapsed && <span>Live Site</span>}
            </Link>
            <button
              type="button"
              onClick={handleLockConsole}
              title="Lock Admin Console"
              className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-slate-900 hover:bg-rose-950/50 border border-slate-800 hover:border-rose-500/40 text-xs font-semibold text-slate-300 hover:text-rose-400 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              {!sidebarCollapsed && <span>Lock</span>}
            </button>
          </div>
        </div>
      </aside>

      {/* MOBILE SLIDE-OVER SIDEBAR */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] h-full bg-slate-950 text-slate-200 border-r border-slate-800 flex flex-col justify-between shadow-2xl z-10">
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Logo />
                <span className="px-2 py-0.5 rounded-md bg-indigo-500/20 text-[10px] font-bold uppercase text-indigo-300">
                  Admin
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close menu"
                className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {navGroups.map((grp) => (
                <div key={grp.group} className="space-y-1.5">
                  <p className="px-2 text-[10px] font-bold uppercase tracking-widest text-slate-500">{grp.group}</p>
                  <div className="space-y-1">
                    {grp.items.map((item) => {
                      const active = tab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setTab(item.id);
                            setEditingBlog(null);
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold transition ${
                            active
                              ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md'
                              : 'text-slate-300 hover:bg-slate-900'
                          }`}
                        >
                          <span className="flex items-center gap-3">
                            <item.icon className="w-4 h-4" />
                            {item.label}
                          </span>
                          {item.badge !== undefined && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/15">
                              {item.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="p-4 border-t border-slate-800 grid grid-cols-2 gap-2">
              <Link
                href="/"
                className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-200"
              >
                <ArrowUpRight className="w-3.5 h-3.5 text-cyan-400" />
                Live Site
              </Link>
              <button
                type="button"
                onClick={handleLockConsole}
                className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs font-semibold text-rose-400"
              >
                <LogOut className="w-3.5 h-3.5" />
                Lock
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* RIGHT CONTENT COLUMN */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <header className="h-16 shrink-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open admin sidebar"
              className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              aria-label="Toggle sidebar width"
              className="hidden lg:inline-flex p-2 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">
                  {allNavItems.find((n) => n.id === tab)?.label}
                </h1>
                <span
                  className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    d1Ready || dbConnected
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  <Database className="w-3 h-3" />
                  {d1Ready || dbConnected ? 'D1 Database Live' : 'Local Fallback (Bind DB)'}
                </span>
              </div>
              <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400 truncate">
                {store.settings.brandName} Control Console
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5">
            <div className="relative hidden md:block w-56 lg:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search users, domains..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowNotifs((s) => !s)}
                aria-label="Notifications"
                className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 relative hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                <Bell className="w-4 h-4" />
                <span className="w-2 h-2 rounded-full bg-rose-500 absolute top-2 right-2" />
              </button>
              {showNotifs && (
                <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 z-30 space-y-2.5">
                  <p className="text-xs font-bold text-slate-900 dark:text-white">System Alerts</p>
                  <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2">
                    <p className="p-2.5 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-300">
                      {openTicketsCount} support tickets awaiting review.
                    </p>
                    <p className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                      All 4 server clusters running within normal CPU thresholds.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 space-y-6">
          <div className="md:hidden relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search users, domains..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-10 pr-4 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {toast && (
            <div className="rounded-2xl bg-emerald-600 text-white px-4 py-3 text-xs sm:text-sm font-semibold shadow-lg flex items-center justify-between gap-3">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {toast}
              </span>
              <button type="button" onClick={() => setToast(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* TAB 1: OVERVIEW (BEST GRAPHIC UI) */}
          {tab === 'overview' && !SHOW_LEGACY_ADMIN_OVERVIEW && <AdminOverviewPanel onGo={(slug) => setTab(ADMIN_TAB_FROM_SLUG[slug] || 'overview')} />}
          {tab === ADMIN_BACKUPS_TAB && <AdminBackupsPanel onNotify={notify} />}
          {tab === ADMIN_SECURITY_TAB && <AdminSecurityPanel onNotify={notify} />}
          {tab === 'overview' && SHOW_LEGACY_ADMIN_OVERVIEW && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[
                  {
                    label: 'Total Accounts',
                    value: users.length.toLocaleString(),
                    delta: `${activeUsersCount} active in console`,
                    icon: Users,
                    grad: 'from-indigo-600 to-blue-600',
                  },
                  {
                    label: 'Hosted Domains',
                    value: domains.length.toLocaleString(),
                    delta: `${domains.length} tracked live`,
                    icon: Globe,
                    grad: 'from-cyan-500 to-sky-600',
                  },
                  {
                    label: 'Monthly Revenue',
                    value: '$0',
                    delta: 'Payments not connected yet',
                    icon: Crown,
                    grad: 'from-emerald-500 to-teal-600',
                  },
                  {
                    label: 'Published Blogs',
                    value: String(store.blogs.filter((b) => b.status === 'published').length),
                    delta: `${openTicketsCount} open support tickets`,
                    icon: BookOpen,
                    grad: 'from-amber-500 to-orange-600',
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm flex items-start justify-between hover:border-indigo-500/40 transition"
                  >
                    <div>
                      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">{kpi.label}</p>
                      <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">{kpi.value}</p>
                      <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 mt-1">{kpi.delta}</p>
                    </div>
                    <div className={`w-11 h-11 rounded-2xl bg-gradient-to-br ${kpi.grad} text-white flex items-center justify-center shadow-md shrink-0`}>
                      <kpi.icon className="w-5 h-5" />
                    </div>
                  </div>
                ))}
              </div>

              {/* Graphic Area Chart + Donut Breakdown */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-7">
                  <AdminCharts joinDates={users.map((u) => u.joinedAt)} />
                </div>
                <div className="xl:col-span-5">
                  <AdminDonutBreakdown
                    freeCount={freeUsersCount}
                    superCount={superUsersCount}
                    businessCount={businessUsersCount}
                  />
                </div>
              </div>

              {/* Cluster Health + Quick Actions & Audit Log */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                      <Server className="w-4 h-4 text-indigo-500" />
                      Global Server Cluster Health
                    </h2>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setTab('blogs');
                          openNewBlogComposer();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold"
                      >
                        + Write Blog
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTab('users');
                          setShowAddUserModal(true);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold"
                      >
                        + Add User
                      </button>
                      <button
                        type="button"
                        onClick={handleExportCsv}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold"
                      >
                        Export CSV
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {clusters.map((cl) => (
                      <div key={cl.id} className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 dark:text-white truncate">{cl.name}</p>
                            <p className="text-[11px] text-slate-500 font-mono truncate">{cl.ip} &bull; {cl.region}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setClusters((prev) => {
                                const next = prev.map((c) =>
                                  c.id === cl.id
                                    ? { ...c, status: (c.status === 'operational' ? 'maintenance' : 'operational') as ServerCluster['status'] }
                                    : c
                                );
                                void syncAdminStoreToD1('clusters', next);
                                return next;
                              });
                              notify(`Toggled cluster status for ${cl.name}`);
                            }}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                              cl.status === 'operational'
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {cl.status === 'operational' ? 'Online' : 'Maint.'}
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-500">
                          <div>
                            <div className="flex justify-between mb-1"><span>CPU</span><span className="font-mono">{cl.cpu}%</span></div>
                            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800"><div className="h-full rounded-full bg-indigo-500" style={{ width: `${cl.cpu}%` }} /></div>
                          </div>
                          <div>
                            <div className="flex justify-between mb-1"><span>RAM</span><span className="font-mono">{cl.ram}%</span></div>
                            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800"><div className="h-full rounded-full bg-cyan-500" style={{ width: `${cl.ram}%` }} /></div>
                          </div>
                          <div>
                            <div className="flex justify-between mb-1"><span>SSD</span><span className="font-mono">{cl.disk}%</span></div>
                            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${cl.disk}%` }} /></div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Live Audit Log */}
                <div className="xl:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                      <Activity className="w-4 h-4 text-cyan-500" />
                      Audit Activity Log
                    </h2>
                    <span className="text-[11px] font-semibold text-slate-400">Live</span>
                  </div>
                  <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                    {auditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/70 dark:border-slate-800 px-3 py-2.5 text-xs space-y-0.5"
                      >
                        <p className="font-semibold text-slate-800 dark:text-slate-200">{log.action}</p>
                        <p className="text-[10px] text-slate-400">{log.time}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: PROPER USERS & ACCOUNTS */}
          {tab === 'users' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5 shadow-sm">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {(['all', 'active', 'pending', 'suspended'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setUserFilter(f)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold capitalize transition ${
                          userFilter === f
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>

                  <select
                    value={planFilter}
                    onChange={(e) => setPlanFilter(e.target.value as 'all' | PlanTier)}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-semibold"
                  >
                    <option value="all">All Plans</option>
                    <option value="Free Forever">Free Forever</option>
                    <option value="Super Cloud">Super Cloud</option>
                    <option value="Business Turbo">Business Turbo</option>
                  </select>
                </div>

                <div className="flex flex-wrap gap-2">
                  {selectedUserIds.length > 0 && (
                    <div className="flex items-center gap-1.5 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-xl px-2.5 py-1">
                      <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                        {selectedUserIds.length} selected
                      </span>
                      <button type="button" onClick={() => handleBulkAction('active')} className="text-[11px] font-semibold text-emerald-600 hover:underline px-1">
                        Activate
                      </button>
                      <button type="button" onClick={() => handleBulkAction('suspended')} className="text-[11px] font-semibold text-amber-600 hover:underline px-1">
                        Suspend
                      </button>
                      <button type="button" onClick={() => handleBulkAction('delete')} className="text-[11px] font-semibold text-rose-600 hover:underline px-1">
                        Delete
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddUserModal(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Account
                  </button>
                </div>
              </div>

              {/* Mobile User Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 md:hidden">
                {filteredUsers.map((u) => {
                  const quotaPct = Math.min(100, Math.round((u.diskUsedMb / Math.max(u.diskQuotaMb, 1)) * 100));
                  return (
                    <div
                      key={u.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex items-center gap-2.5">
                          <UserAvatar user={u} />
                          <button type="button" onClick={() => setViewingUser(u)} className="min-w-0 text-left" title="View full details">
                            <p className="font-bold text-sm text-slate-900 dark:text-white truncate hover:text-indigo-600 hover:underline">{u.name}</p>
                            <p className="text-xs text-slate-500 truncate">{u.email}</p>
                          </button>
                        </div>
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold capitalize shrink-0 ${statusBadge(u.status)}`}>
                          {u.status}
                        </span>
                      </div>

                      <p className="text-xs text-slate-500">
                        Registered: <span className="font-semibold text-slate-700 dark:text-slate-300">{formatRegisteredAt(u)}</span>
                        {u.provider === 'google' && <span className="ml-1 text-[10px] font-bold text-sky-600">• Google</span>}
                      </p>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span>{u.plan} &bull; {u.country}</span>
                          <span className="font-mono">{u.diskUsedMb} MB ({quotaPct}%)</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${quotaPct}%` }} />
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => setEditingUser(u)}
                          className="flex-1 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                        >
                          Manage
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextStatus: AccountStatus = u.status === 'suspended' ? 'active' : 'suspended';
                            updateUsers(users.map((item) => (item.id === u.id ? { ...item, status: nextStatus } : item)));
                            notify(`${u.name} marked as ${nextStatus}`);
                          }}
                          className="flex-1 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                        >
                          {u.status === 'suspended' ? 'Activate' : 'Suspend'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop / Tablet Full Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-xs uppercase">
                      <th className="py-3 pr-2 w-8">
                        <input
                          type="checkbox"
                          checked={filteredUsers.length > 0 && selectedUserIds.length === filteredUsers.length}
                          onChange={(e) => setSelectedUserIds(e.target.checked ? filteredUsers.map((u) => u.id) : [])}
                          aria-label="Select all users"
                          className="rounded text-indigo-600"
                        />
                      </th>
                      <th className="py-3 px-3 font-bold">Customer</th>
                      <th className="py-3 px-3 font-bold">Registered On</th>
                      <th className="py-3 px-3 font-bold">Plan</th>
                      <th className="py-3 px-3 font-bold">Disk &amp; Traffic</th>
                      <th className="py-3 px-3 font-bold">Status</th>
                      <th className="py-3 pl-3 font-bold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredUsers.map((u) => {
                      const quotaPct = Math.min(100, Math.round((u.diskUsedMb / Math.max(u.diskQuotaMb, 1)) * 100));
                      return (
                        <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-3.5 pr-2">
                            <input
                              type="checkbox"
                              checked={selectedUserIds.includes(u.id)}
                              onChange={(e) =>
                                setSelectedUserIds((prev) =>
                                  e.target.checked ? [...prev, u.id] : prev.filter((id) => id !== u.id)
                                )
                              }
                              aria-label={`Select ${u.name}`}
                              className="rounded text-indigo-600"
                            />
                          </td>
                          <td className="py-3.5 px-3">
                            <div className="flex items-center gap-2.5">
                              <UserAvatar user={u} />
                              <button type="button" onClick={() => setViewingUser(u)} className="min-w-0 text-left" title="View full details">
                                <p className="font-bold text-slate-900 dark:text-white hover:text-indigo-600 hover:underline">{u.name}</p>
                                <p className="text-xs text-slate-500">{u.email} &bull; {u.country}</p>
                              </button>
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {formatRegisteredAt(u)}
                            {u.provider === 'google' && (
                              <span className="block text-[10px] font-bold text-sky-600">Signed up with Google</span>
                            )}
                          </td>
                          <td className="py-3.5 px-3">
                            <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold">
                              {u.plan}
                            </span>
                          </td>
                          <td className="py-3.5 px-3 min-w-[140px]">
                            <div className="flex items-center justify-between text-[11px] font-mono text-slate-600 dark:text-slate-300 mb-1">
                              <span>{u.diskUsedMb} MB</span>
                              <span>{u.bandwidthGb} GB</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                              <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${quotaPct}%` }} />
                            </div>
                          </td>
                          <td className="py-3.5 px-3">
                            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold capitalize ${statusBadge(u.status)}`}>
                              {u.status}
                            </span>
                          </td>
                          <td className="py-3.5 pl-3 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setViewingUser(u)}
                              className="px-2.5 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950"
                            >
                              Details
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingUser(u)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              Manage
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const nextStatus: AccountStatus = u.status === 'suspended' ? 'active' : 'suspended';
                                updateUsers(users.map((item) => (item.id === u.id ? { ...item, status: nextStatus } : item)));
                                notify(`${u.name} marked as ${nextStatus}`);
                              }}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              {u.status === 'suspended' ? 'Activate' : 'Suspend'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                updateUsers(users.filter((item) => item.id !== u.id));
                                notify(`Removed ${u.email}`);
                              }}
                              aria-label={`Delete ${u.name}`}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 align-middle"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: DOMAINS & SSL */}
          {tab === 'domains' && (
            <DomainsSslPanel domains={domains} setDomains={updateDomains} search={search} onNotify={notify} />
          )}

          {/* TAB 4: PROFESSIONAL PLANS & QUOTAS (SYNCED TO MAIN SITE) */}
          {tab === 'plans' && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 px-4 py-3 text-sm text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>Note:</strong> the website now shows plans and prices from <strong>Payments → Paid plans &amp; prices</strong> (Home, Pricing, Dashboard and Create Website). The values on this older page are not shown on the website.
                </span>
                <a href="/payments" className="font-bold text-amber-800 dark:text-amber-200 underline">
                  Open Payments &rarr;
                </a>
              </div>
              <div className="rounded-2xl bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/70 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Changes saved here update <strong>Home (/)</strong>, <strong>Free Hosting (/free-hosting/)</strong>, and <strong>Premium Hosting (/premium-hosting/)</strong> live.
                </span>
                <Link href="/premium-hosting/" className="font-bold text-indigo-600 dark:text-indigo-400 hover:underline">
                  Preview Pricing Page &rarr;
                </Link>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
                {draftPlans.map((plan) => (
                  <div key={plan.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4 shadow-sm flex flex-col justify-between">
                    <div className="space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="text"
                          value={plan.name}
                          onChange={(e) =>
                            setDraftPlans((prev) =>
                              prev.map((p) => (p.id === plan.id ? { ...p, name: e.target.value } : p))
                            )
                          }
                          className="text-lg font-extrabold text-slate-900 dark:text-white bg-transparent border-b border-transparent focus:border-indigo-500 focus:outline-none w-full"
                        />
                        <HardDrive className="w-5 h-5 text-indigo-500 shrink-0" />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Monthly ($)</label>
                          <input
                            type="number"
                            step="0.01"
                            value={plan.monthlyPrice}
                            onChange={(e) =>
                              setDraftPlans((prev) =>
                                prev.map((p) => (p.id === plan.id ? { ...p, monthlyPrice: Number(e.target.value) } : p))
                              )
                            }
                            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Yearly/mo ($)</label>
                          <input
                            type="number"
                            step="0.01"
                            value={plan.yearlyMonthlyPrice}
                            onChange={(e) =>
                              setDraftPlans((prev) =>
                                prev.map((p) =>
                                  p.id === plan.id ? { ...p, yearlyMonthlyPrice: Number(e.target.value) } : p
                                )
                              )
                            }
                            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Disk Quota</label>
                          <input
                            type="text"
                            value={plan.diskQuota}
                            onChange={(e) =>
                              setDraftPlans((prev) =>
                                prev.map((p) => (p.id === plan.id ? { ...p, diskQuota: e.target.value } : p))
                              )
                            }
                            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs sm:text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Daily Hits</label>
                          <input
                            type="text"
                            value={plan.dailyHitsLimit}
                            onChange={(e) =>
                              setDraftPlans((prev) =>
                                prev.map((p) => (p.id === plan.id ? { ...p, dailyHitsLimit: e.target.value } : p))
                              )
                            }
                            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs sm:text-sm"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">Badge &amp; Tagline</label>
                        <input
                          type="text"
                          value={plan.badge || ''}
                          onChange={(e) =>
                            setDraftPlans((prev) =>
                              prev.map((p) => (p.id === plan.id ? { ...p, badge: e.target.value } : p))
                            )
                          }
                          placeholder="Badge (e.g. Best Value)"
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs mb-2"
                        />
                        <textarea
                          rows={2}
                          value={plan.tagline}
                          onChange={(e) =>
                            setDraftPlans((prev) =>
                              prev.map((p) => (p.id === plan.id ? { ...p, tagline: e.target.value } : p))
                            )
                          }
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          Feature Highlights (one per line)
                        </label>
                        <textarea
                          rows={5}
                          value={plan.highlights.join('\n')}
                          onChange={(e) =>
                            setDraftPlans((prev) =>
                              prev.map((p) =>
                                p.id === plan.id
                                  ? { ...p, highlights: e.target.value.split('\n').filter((line) => line.trim() !== '') }
                                  : p
                              )
                            )
                          }
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-3 text-xs pt-1">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={plan.autoSsl}
                            onChange={(e) =>
                              setDraftPlans((prev) =>
                                prev.map((p) => (p.id === plan.id ? { ...p, autoSsl: e.target.checked } : p))
                              )
                            }
                            className="rounded text-indigo-600"
                          />
                          <span>AutoSSL</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={plan.softaculous}
                            onChange={(e) =>
                              setDraftPlans((prev) =>
                                prev.map((p) => (p.id === plan.id ? { ...p, softaculous: e.target.checked } : p))
                              )
                            }
                            className="rounded text-indigo-600"
                          />
                          <span>Softaculous</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(plan.popular)}
                            onChange={(e) =>
                              setDraftPlans((prev) =>
                                prev.map((p) => (p.id === plan.id ? { ...p, popular: e.target.checked } : p))
                              )
                            }
                            className="rounded text-indigo-600"
                          />
                          <span>Popular</span>
                        </label>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSavePlan(plan.id)}
                      className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition shadow-sm"
                    >
                      <Save className="w-3.5 h-3.5" />
                      Save &amp; Sync {plan.name}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 5: SUPPORT TICKETS */}
          {tab === 'hosting' && <AdminHostingPanel onNotify={notify} />}
          {tab === ADMIN_STATIC_SITES_TAB && <AdminStaticSitesPanel onNotify={notify} />}
          {tab === ADMIN_SERVERS_TAB && <AdminServersPanel onNotify={notify} />}
          {tab === ADMIN_PHP_TAB && <AdminPhpSitesPanel onNotify={notify} />}
          {tab === ADMIN_PAYMENTS_TAB && <AdminPaymentsPanel onNotify={notify} section="methods" />}
          {tab === ADMIN_ORDERS_TAB && <AdminPaymentsPanel onNotify={notify} section="orders" />}
          {tab === ADMIN_MALWARE_TAB && <AdminMalwarePanel onNotify={notify} />}
          {tab === ADMIN_TRAFFIC_TAB && <AdminTrafficPanel />}
          {tab === ADMIN_ACTIVITY_TAB && (
            <AdminActivityPanel
              onNotify={notify}
              onOpenUser={(email) => setViewingUser(users.find((u) => u.email.toLowerCase() === email.toLowerCase()) || ({ email, name: email } as AdminUser))}
            />
          )}
          {tab === ADMIN_LOGINS_TAB && (
            <AdminLoginHistoryPanel
              onOpenUser={(email) => setViewingUser(users.find((u) => u.email.toLowerCase() === email.toLowerCase()) || ({ email, name: email } as AdminUser))}
            />
          )}

          {tab === 'tickets' && (
            <SupportDeskPanel tickets={tickets} setTickets={updateTickets} search={search} onNotify={notify} />
          )}

          {/* TAB 6: PROFESSIONAL BLOGS CMS WITH TINYMCE */}
          {tab === 'blogs' && (
            <div className="space-y-5">
              {editingBlog ? (
                <form
                  onSubmit={handleSaveBlog}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-7 space-y-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                    <button
                      type="button"
                      onClick={() => setEditingBlog(null)}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Back to Posts
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewBlogHtml((p) => !p)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {previewBlogHtml ? 'Back to TinyMCE' : 'Preview Output'}
                      </button>
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-sm"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Publish &amp; Save
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                        Article Title
                      </label>
                      <input
                        type="text"
                        required
                        value={editingBlog.title}
                        onChange={(e) => {
                          const nextTitle = e.target.value;
                          setEditingBlog((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  title: nextTitle,
                                  slug: prev.slug === '' || prev.slug === toSlug(prev.title) ? toSlug(nextTitle) : prev.slug,
                                }
                              : prev
                          );
                        }}
                        placeholder="e.g. How to Deploy WordPress with Cloudflare Free SSL"
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-4 py-2.5 text-sm font-semibold"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                          <Link2 className="w-3.5 h-3.5 text-indigo-500" />
                          URL Slug
                        </label>
                        <button
                          type="button"
                          onClick={() => setEditingBlog({ ...editingBlog, slug: toSlug(editingBlog.title) })}
                          className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          Generate from Title
                        </button>
                      </div>
                      <div className="flex items-center rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 overflow-hidden">
                        <span className="px-3 py-2.5 bg-slate-100 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-500 shrink-0">
                          /blogs/?post=
                        </span>
                        <input
                          type="text"
                          required
                          value={editingBlog.slug}
                          onChange={(e) => setEditingBlog({ ...editingBlog, slug: toSlug(e.target.value) })}
                          placeholder="your-custom-blog-slug"
                          className="w-full bg-transparent px-3 py-2.5 text-sm font-mono text-slate-900 dark:text-white focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                        Category
                      </label>
                      <select
                        value={editingBlog.category}
                        onChange={(e) => setEditingBlog({ ...editingBlog, category: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                      >
                        <option>Getting Started</option>
                        <option>Domains &amp; DNS</option>
                        <option>SSL &amp; Security</option>
                        <option>WordPress &amp; Apps</option>
                        <option>Databases &amp; PHP</option>
                        <option>Email &amp; FTP</option>
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                          Status
                        </label>
                        <select
                          value={editingBlog.status}
                          onChange={(e) =>
                            setEditingBlog({ ...editingBlog, status: e.target.value as 'published' | 'draft' })
                          }
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm"
                        >
                          <option value="published">Published</option>
                          <option value="draft">Draft</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                          Read Time
                        </label>
                        <input
                          type="text"
                          value={editingBlog.readTime}
                          onChange={(e) => setEditingBlog({ ...editingBlog, readTime: e.target.value })}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                        Author Name
                      </label>
                      <input
                        type="text"
                        value={editingBlog.author}
                        onChange={(e) => setEditingBlog({ ...editingBlog, author: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                        Cover Theme Accent
                      </label>
                      <select
                        value={editingBlog.gradient}
                        onChange={(e) => setEditingBlog({ ...editingBlog, gradient: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                      >
                        {GRADIENT_OPTIONS.map((g) => (
                          <option key={g.value} value={g.value}>
                            {g.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                        Excerpt / SEO Summary
                      </label>
                      <textarea
                        rows={2}
                        value={editingBlog.summary}
                        onChange={(e) => setEditingBlog({ ...editingBlog, summary: e.target.value })}
                        placeholder="Short description shown on the Blogs feed card..."
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm"
                      />
                    </div>
                  </div>

                  {/* TinyMCE Rich Text Editor or HTML Preview */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">
                      Article Content (TinyMCE Rich Editor)
                    </label>
                    {previewBlogHtml ? (
                      <div
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-6 prose prose-sm dark:prose-invert max-w-none space-y-3"
                        dangerouslySetInnerHTML={{ __html: sanitizeBlogHtml(editingBlog.contentHtml) }}
                      />
                    ) : (
                      <TinyMceEditor
                        value={editingBlog.contentHtml}
                        onChange={(html) => setEditingBlog((prev) => (prev ? { ...prev, contentHtml: html } : prev))}
                      />
                    )}
                  </div>
                </form>
              ) : (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                        Blogs CMS (TinyMCE Powered)
                      </h2>
                      <p className="text-xs text-slate-500">
                        Write, format, and publish full articles directly to{' '}
                        <Link href="/blogs/" className="text-indigo-500 font-semibold hover:underline">
                          /blogs/
                        </Link>
                        .
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={openNewBlogComposer}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-sm"
                    >
                      <Plus className="w-4 h-4" />
                      Write New Blog
                    </button>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {store.blogs.map((post) => (
                      <div key={post.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-bold uppercase text-indigo-600 dark:text-indigo-400">
                              {post.category}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                post.status === 'published'
                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                  : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {post.status}
                            </span>
                          </div>
                          <p className="font-bold text-sm text-slate-900 dark:text-white">{post.title}</p>
                          <p className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400">
                            Slug: /blogs/?post={post.slug}
                          </p>
                          <p className="text-xs text-slate-500">
                            By {post.author} &bull; {post.views.toLocaleString()} reads &bull; {post.publishedAt}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewBlogHtml(false);
                              setEditingBlog(post);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 text-xs font-semibold"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Edit in TinyMCE
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              updateStore((prev) => {
                                const nextBlogs: ManagedBlogPost[] = prev.blogs.map((b) =>
                                  b.id === post.id
                                    ? { ...b, status: b.status === 'published' ? 'draft' : 'published' }
                                    : b
                                );
                                void syncAdminStoreToD1('blogs', nextBlogs);
                                return { ...prev, blogs: nextBlogs };
                              });
                              notify(`Updated publish status for "${post.title}"`);
                            }}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                          >
                            {post.status === 'published' ? 'Draft' : 'Publish'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              updateStore((prev) => {
                                const nextBlogs = prev.blogs.filter((b) => b.id !== post.id);
                                void syncAdminStoreToD1('blogs', nextBlogs);
                                return { ...prev, blogs: nextBlogs };
                              });
                              notify('Blog post deleted');
                            }}
                            aria-label="Delete blog post"
                            className="p-2 rounded-xl text-slate-400 hover:text-rose-500"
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

          {/* Blogs CMS add-on: SEO fields per post, AdSense settings and approval checklist */}
          {tab === 'blogs' && <AdminBlogSeoPanel editingPostId={editingBlog ? editingBlog.id : null} />}

          {/* TAB 7: PROFESSIONAL PLATFORM SETTINGS (SYNCED TO MAIN SITE) */}
          {tab === 'settings' && (
            <AdminSettingsPanel
              draftSettings={draftSettings}
              setDraftSettings={setDraftSettings}
              onSave={handleSaveSettings}
              onResetDefaults={handleResetDemo}
              onNotify={notify}
              emailProviderReady={emailProviderReady}
            />
          )}
        </main>
      </div>

      {/* Add User Modal */}
      {showAddUserModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Create Hosting Account</h2>
              <button type="button" onClick={() => setShowAddUserModal(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddUser} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Customer Full Name"
                value={newUserForm.name}
                onChange={(e) => setNewUserForm({ ...newUserForm, name: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              />
              <input
                type="email"
                required
                placeholder="Customer Email"
                value={newUserForm.email}
                onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              />
              <input
                type="text"
                placeholder="Domain (optional, e.g. site.freehostinghub.org)"
                value={newUserForm.domain}
                onChange={(e) => setNewUserForm({ ...newUserForm, domain: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={newUserForm.plan}
                  onChange={(e) => setNewUserForm({ ...newUserForm, plan: e.target.value as PlanTier })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm"
                >
                  <option value="Free Forever">Free Forever</option>
                  <option value="Super Cloud">Super Cloud</option>
                  <option value="Business Turbo">Business Turbo</option>
                </select>
                <input
                  type="text"
                  placeholder="Country"
                  value={newUserForm.country}
                  onChange={(e) => setNewUserForm({ ...newUserForm, country: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm"
                />
              </div>
              <button type="submit" className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold">
                Provision Account
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Full user details (hosting accounts, subdomains, domains, apps, databases...) */}
      {viewingUser && (
        <AdminUserDetailPanel
          email={viewingUser.email}
          fallbackName={viewingUser.name}
          onClose={() => setViewingUser(null)}
        />
      )}

      {/* Manage / Edit Existing User Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Manage Account ({editingUser.id})</h2>
              <button type="button" onClick={() => setEditingUser(null)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEditedUser} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Customer Name</label>
                <input
                  type="text"
                  required
                  value={editingUser.name}
                  onChange={(e) => setEditingUser({ ...editingUser, name: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Primary Domain</label>
                <input
                  type="text"
                  required
                  value={editingUser.domain}
                  onChange={(e) => setEditingUser({ ...editingUser, domain: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">Plan Tier</label>
                  <select
                    value={editingUser.plan}
                    onChange={(e) => setEditingUser({ ...editingUser, plan: e.target.value as PlanTier })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="Free Forever">Free Forever</option>
                    <option value="Super Cloud">Super Cloud</option>
                    <option value="Business Turbo">Business Turbo</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">Account Status</label>
                  <select
                    value={editingUser.status}
                    onChange={(e) => setEditingUser({ ...editingUser, status: e.target.value as AccountStatus })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="active">Active</option>
                    <option value="pending">Pending</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>
              </div>
              <button type="submit" className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold">
                Save Customer Changes
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
