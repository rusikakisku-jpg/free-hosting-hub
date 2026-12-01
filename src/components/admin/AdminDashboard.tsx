'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  BookOpen,
  CheckCircle2,
  Cloud,
  Crown,
  Download,
  Globe,
  HardDrive,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { AdminCharts } from './AdminCharts';
import {
  AccountStatus,
  AdminBlogPost,
  AdminDomain,
  AdminTicket,
  AdminUser,
  initialBlogPosts,
  initialClusters,
  initialDomains,
  initialTickets,
  initialUsers,
  PlanTier,
  ServerCluster,
} from './adminData';
import { siteConfig } from '@/config/site';

type AdminTab = 'overview' | 'users' | 'domains' | 'plans' | 'tickets' | 'blogs' | 'settings';

interface PlanConfig {
  id: string;
  name: PlanTier;
  monthlyPrice: number;
  diskLabel: string;
  dailyHitsLabel: string;
  autoSsl: boolean;
  softaculous: boolean;
}

const defaultPlansConfig: PlanConfig[] = [
  { id: 'free', name: 'Free Forever', monthlyPrice: 0, diskLabel: '5 GB SSD', dailyHitsLabel: '50,000 / day', autoSsl: true, softaculous: true },
  { id: 'super', name: 'Super Cloud', monthlyPrice: 2.49, diskLabel: 'Unlimited NVMe', dailyHitsLabel: 'Unlimited', autoSsl: true, softaculous: true },
  { id: 'business', name: 'Business Turbo', monthlyPrice: 5.49, diskLabel: 'Unlimited NVMe', dailyHitsLabel: 'Unlimited', autoSsl: true, softaculous: true },
];

export function AdminDashboard() {
  const [mounted, setMounted] = useState(false);
  const [unlocked, setUnlocked] = useState(true);
  const [adminName, setAdminName] = useState('Super Admin');
  const [adminEmailInput, setAdminEmailInput] = useState('admin@freehostinghub.com');

  const [tab, setTab] = useState<AdminTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [showNotifs, setShowNotifs] = useState(false);

  const [users, setUsers] = useState<AdminUser[]>(initialUsers);
  const [userFilter, setUserFilter] = useState<'all' | AccountStatus>('all');
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [newUserForm, setNewUserForm] = useState({ name: '', email: '', domain: '', plan: 'Free Forever' as PlanTier });

  const [domains, setDomains] = useState<AdminDomain[]>(initialDomains);
  const [clusters, setClusters] = useState<ServerCluster[]>(initialClusters);
  const [plansConfig, setPlansConfig] = useState<PlanConfig[]>(defaultPlansConfig);

  const [tickets, setTickets] = useState<AdminTicket[]>(initialTickets);
  const [selectedTicketId, setSelectedTicketId] = useState<string>(initialTickets[0].id);
  const [replyText, setReplyText] = useState('');

  const [blogs, setBlogs] = useState<AdminBlogPost[]>(initialBlogPosts);
  const [showAddBlogModal, setShowAddBlogModal] = useState(false);
  const [newBlogForm, setNewBlogForm] = useState({ title: '', category: 'Getting Started', summary: '' });

  const [platformSettings, setPlatformSettings] = useState({
    brandName: siteConfig.name,
    supportEmail: siteConfig.email.support,
    googleClientId: siteConfig.integrations.googleClientId || '',
    maintenanceMode: false,
    allowRegistrations: true,
    requireEmailVerification: true,
  });

  useEffect(() => {
    setMounted(true);
    try {
      const savedLock = localStorage.getItem('fhh_admin_unlocked');
      if (savedLock === 'false') setUnlocked(false);
      const savedSettings = localStorage.getItem('fhh_admin_settings');
      if (savedSettings) setPlatformSettings(JSON.parse(savedSettings));
      const savedUsers = localStorage.getItem('fhh_admin_users');
      if (savedUsers) setUsers(JSON.parse(savedUsers));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      const statusOk = userFilter === 'all' || u.status === userFilter;
      const qOk =
        !q ||
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.domain.toLowerCase().includes(q);
      return statusOk && qOk;
    });
  }, [users, userFilter, search]);

  const filteredDomains = useMemo(() => {
    const q = search.trim().toLowerCase();
    return domains.filter((d) => !q || d.domain.toLowerCase().includes(q) || d.ownerEmail.toLowerCase().includes(q));
  }, [domains, search]);

  const activeTicket = tickets.find((t) => t.id === selectedTicketId) || tickets[0];
  const openTicketsCount = tickets.filter((t) => t.status !== 'resolved').length;
  const activeUsersCount = users.filter((u) => u.status === 'active').length;

  const updateUsers = (next: AdminUser[]) => {
    setUsers(next);
    try {
      localStorage.setItem('fhh_admin_users', JSON.stringify(next));
    } catch {
      // Ignore
    }
  };

  const handleAddUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserForm.name.trim() || !newUserForm.email.includes('@')) return;
    const created: AdminUser = {
      id: `usr-${Math.floor(200 + Math.random() * 800)}`,
      name: newUserForm.name.trim(),
      email: newUserForm.email.trim(),
      domain: newUserForm.domain.trim() || `${newUserForm.name.toLowerCase().replace(/[^a-z0-9]/g, '')}.freehostinghub.org`,
      plan: newUserForm.plan,
      status: 'active',
      diskUsedMb: 18,
      diskQuotaMb: newUserForm.plan === 'Free Forever' ? 5120 : 51200,
      bandwidthGb: 0.2,
      country: 'Global',
      joinedAt: new Date().toISOString().slice(0, 10),
    };
    updateUsers([created, ...users]);
    setNewUserForm({ name: '', email: '', domain: '', plan: 'Free Forever' });
    setShowAddUserModal(false);
    notify(`Provisioned hosting account for ${created.name}`);
  };

  const handleExportCsv = () => {
    const header = 'ID,Name,Email,Domain,Plan,Status,DiskUsedMB,BandwidthGB,Joined\n';
    const rows = users
      .map((u) => `${u.id},"${u.name}",${u.email},${u.domain},${u.plan},${u.status},${u.diskUsedMb},${u.bandwidthGb},${u.joinedAt}`)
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

  const handleSendReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyText.trim() || !activeTicket) return;
    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setTickets((prev) =>
      prev.map((t) =>
        t.id === activeTicket.id
          ? {
              ...t,
              status: 'in_progress',
              updatedAt: 'Just now',
              messages: [...t.messages, { sender: 'admin', text: replyText.trim(), time: now }],
            }
          : t
      )
    );
    setReplyText('');
    notify(`Reply sent on ${activeTicket.id}`);
  };

  const handleAddBlog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBlogForm.title.trim()) return;
    const created: AdminBlogPost = {
      id: `post-${Date.now()}`,
      title: newBlogForm.title.trim(),
      category: newBlogForm.category,
      status: 'published',
      views: 1,
      updatedAt: new Date().toISOString().slice(0, 10),
      summary: newBlogForm.summary.trim() || 'Published from Free Hosting Hub Admin Console.',
    };
    setBlogs([created, ...blogs]);
    setNewBlogForm({ title: '', category: 'Getting Started', summary: '' });
    setShowAddBlogModal(false);
    notify('New blog post published!');
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      localStorage.setItem('fhh_admin_settings', JSON.stringify(platformSettings));
    } catch {
      // Ignore
    }
    notify('Platform settings saved securely.');
  };

  const handleResetDemo = () => {
    setUsers(initialUsers);
    setDomains(initialDomains);
    setClusters(initialClusters);
    setTickets(initialTickets);
    setBlogs(initialBlogPosts);
    setPlansConfig(defaultPlansConfig);
    try {
      localStorage.removeItem('fhh_admin_users');
      localStorage.removeItem('fhh_admin_settings');
    } catch {
      // Ignore
    }
    notify('Admin console data reset to defaults.');
  };

  const navItems: { id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: string | number }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'users', label: 'Users & Accounts', icon: Users, badge: users.length },
    { id: 'domains', label: 'Domains & SSL', icon: Globe, badge: domains.length },
    { id: 'plans', label: 'Plans & Quotas', icon: Crown },
    { id: 'tickets', label: 'Support Desk', icon: MessageSquare, badge: openTicketsCount || undefined },
    { id: 'blogs', label: 'Blogs CMS', icon: BookOpen, badge: blogs.length },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const statusBadge = (status: AccountStatus) => {
    if (status === 'active') return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400';
    if (status === 'pending') return 'bg-amber-500/15 text-amber-600 dark:text-amber-400';
    return 'bg-rose-500/15 text-rose-600 dark:text-rose-400';
  };

  if (!mounted) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-sm font-semibold text-slate-500 animate-pulse">Loading Admin Console...</div>
      </div>
    );
  }

  if (!unlocked) {
    return (
      <section className="min-h-[80vh] bg-grid-pattern flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-3xl glass-card p-7 sm:p-8 shadow-2xl space-y-5 text-center">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/30">
            <Shield className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">Admin Console Locked</h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Sign in to manage Free Hosting Hub users, clusters, domains, tickets, and platform settings.
            </p>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAdminName(adminEmailInput.split('@')[0] || 'Super Admin');
              setUnlocked(true);
              try {
                localStorage.setItem('fhh_admin_unlocked', 'true');
              } catch {
                // Ignore
              }
            }}
            className="space-y-3 text-left"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Admin Email</label>
              <input
                type="email"
                required
                value={adminEmailInput}
                onChange={(e) => setAdminEmailInput(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold shadow-lg shadow-indigo-600/25 transition"
            >
              Unlock Admin Dashboard
            </button>
          </form>
        </div>
      </section>
    );
  }

  return (
    <section className="min-h-screen bg-slate-100/70 dark:bg-slate-950 py-6 sm:py-8">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col lg:flex-row gap-6 items-start">
          {/* Desktop Sidebar */}
          <aside className="hidden lg:flex flex-col w-64 shrink-0 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm sticky top-24">
            <div className="px-3 py-3 border-b border-slate-100 dark:border-slate-800 mb-3">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-900 dark:text-white">
                  Admin Console
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5 truncate">{platformSettings.brandName}</p>
            </div>

            <nav className="space-y-1 flex-1" aria-label="Admin Navigation">
              {navItems.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition ${
                      active
                        ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <item.icon className="w-4 h-4 shrink-0" />
                      {item.label}
                    </span>
                    {item.badge !== undefined && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="pt-4 mt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/70 dark:border-slate-800">
                <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{adminName}</p>
                <p className="text-[11px] text-slate-500 truncate">{adminEmailInput}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setUnlocked(false);
                  try {
                    localStorage.setItem('fhh_admin_unlocked', 'false');
                  } catch {
                    // Ignore
                  }
                }}
                className="w-full flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-600 transition"
              >
                <LogOut className="w-3.5 h-3.5" />
                Lock Console
              </button>
            </div>
          </aside>

          {/* Mobile Drawer */}
          {mobileMenuOpen && (
            <div className="fixed inset-0 z-50 lg:hidden bg-slate-950/70 backdrop-blur-sm flex">
              <div className="w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full p-5 flex flex-col justify-between shadow-2xl overflow-y-auto">
                <div>
                  <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-4">
                    <span className="font-extrabold text-sm text-slate-900 dark:text-white">Admin Menu</span>
                    <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1.5 rounded-lg text-slate-500">
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                  <div className="space-y-1">
                    {navItems.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setTab(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold ${
                          tab === item.id
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <item.icon className="w-4 h-4" />
                          {item.label}
                        </span>
                        {item.badge !== undefined && <span className="text-xs font-bold">{item.badge}</span>}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setUnlocked(false);
                    setMobileMenuOpen(false);
                  }}
                  className="w-full py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold text-rose-600"
                >
                  Lock Admin Console
                </button>
              </div>
              <div className="flex-1" onClick={() => setMobileMenuOpen(false)} />
            </div>
          )}

          {/* Main Admin Workspace */}
          <div className="flex-1 min-w-0 w-full space-y-6">
            {/* Top Bar */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-6 py-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label="Open admin menu"
                  className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200"
                >
                  <Menu className="w-5 h-5" />
                </button>
                <div>
                  <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white capitalize">
                    {navItems.find((n) => n.id === tab)?.label}
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Manage infrastructure, customer websites, billing tiers &amp; support operations.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <div className="relative flex-1 sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search users, domains..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowNotifs((s) => !s)}
                    aria-label="Notifications"
                    className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 relative"
                  >
                    <Bell className="w-4 h-4" />
                    <span className="w-2 h-2 rounded-full bg-rose-500 absolute top-2 right-2" />
                  </button>
                  {showNotifs && (
                    <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 z-30 space-y-2.5">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">System Alerts</p>
                      <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2">
                        <p className="p-2 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300">
                          {openTicketsCount} support tickets awaiting review.
                        </p>
                        <p className="p-2 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                          All 4 server clusters running within normal CPU thresholds.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Action Toast */}
            {toast && (
              <div className="rounded-xl bg-emerald-600 text-white px-4 py-3 text-xs sm:text-sm font-semibold shadow-lg flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" />
                  {toast}
                </span>
                <button type="button" onClick={() => setToast(null)}>
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* TAB 1: OVERVIEW */}
            {tab === 'overview' && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                  {[
                    { label: 'Total Accounts', value: '451,950', delta: `+${activeUsersCount} active demo`, icon: Users, color: 'text-indigo-500 bg-indigo-500/10' },
                    { label: 'Hosted Domains', value: '518,420', delta: '+142 today', icon: Globe, color: 'text-cyan-500 bg-cyan-500/10' },
                    { label: 'Monthly Revenue', value: '$36,950', delta: '+18.4% MoM', icon: Crown, color: 'text-emerald-500 bg-emerald-500/10' },
                    { label: 'Open Tickets', value: String(openTicketsCount), delta: 'Avg reply 14m', icon: MessageSquare, color: 'text-amber-500 bg-amber-500/10' },
                  ].map((kpi) => (
                    <div
                      key={kpi.label}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm flex items-start justify-between"
                    >
                      <div>
                        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">{kpi.label}</p>
                        <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">{kpi.value}</p>
                        <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 mt-1">{kpi.delta}</p>
                      </div>
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${kpi.color}`}>
                        <kpi.icon className="w-5 h-5" />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                  <div className="xl:col-span-7">
                    <AdminCharts />
                  </div>

                  {/* Server Clusters Health */}
                  <div className="xl:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4 shadow-sm">
                    <div className="flex items-center justify-between">
                      <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                        <Server className="w-4 h-4 text-indigo-500" />
                        Cluster Health
                      </h2>
                      <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">4 Nodes Online</span>
                    </div>

                    <div className="space-y-3">
                      {clusters.map((cl) => (
                        <div key={cl.id} className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <div>
                              <p className="font-bold text-slate-900 dark:text-white">{cl.name}</p>
                              <p className="text-[11px] text-slate-500 font-mono">{cl.ip} &bull; {cl.region}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setClusters((prev) =>
                                  prev.map((c) =>
                                    c.id === cl.id
                                      ? { ...c, status: c.status === 'operational' ? 'maintenance' : 'operational' }
                                      : c
                                  )
                                );
                                notify(`Toggled cluster status for ${cl.name}`);
                              }}
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                cl.status === 'operational'
                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {cl.status === 'operational' ? 'Operational' : 'Maintenance'}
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
                </div>
              </div>
            )}

            {/* TAB 2: USERS & ACCOUNTS */}
            {tab === 'users' && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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

                  <div className="flex flex-wrap gap-2">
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

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-xs uppercase">
                        <th className="py-3 pr-4 font-bold">Customer</th>
                        <th className="py-3 px-3 font-bold">Primary Domain</th>
                        <th className="py-3 px-3 font-bold">Plan</th>
                        <th className="py-3 px-3 font-bold">Disk</th>
                        <th className="py-3 px-3 font-bold">Status</th>
                        <th className="py-3 pl-3 font-bold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredUsers.map((u) => (
                        <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-3.5 pr-4">
                            <p className="font-bold text-slate-900 dark:text-white">{u.name}</p>
                            <p className="text-xs text-slate-500">{u.email}</p>
                          </td>
                          <td className="py-3.5 px-3 font-mono text-xs text-indigo-600 dark:text-indigo-400">{u.domain}</td>
                          <td className="py-3.5 px-3">
                            <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold">
                              {u.plan}
                            </span>
                          </td>
                          <td className="py-3.5 px-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                            {u.diskUsedMb} MB
                          </td>
                          <td className="py-3.5 px-3">
                            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold capitalize ${statusBadge(u.status)}`}>
                              {u.status}
                            </span>
                          </td>
                          <td className="py-3.5 pl-3 text-right space-x-1.5 whitespace-nowrap">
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
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 3: DOMAINS & SSL */}
            {tab === 'domains' && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-white">Hosted Domains &amp; TLS Registry</h2>
                  <span className="text-xs text-slate-500">{filteredDomains.length} domains</span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredDomains.map((dom) => (
                    <div key={dom.id} className="py-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-sm text-slate-900 dark:text-white">{dom.domain}</span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold">
                            {dom.type}
                          </span>
                          <span className="text-[11px] text-slate-500">&bull; {dom.cluster}</span>
                        </div>
                        <p className="text-xs text-slate-500">Owner: {dom.ownerEmail}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setDomains((prev) =>
                              prev.map((d) => (d.id === dom.id ? { ...d, cloudflareProxied: !d.cloudflareProxied } : d))
                            );
                            notify(`Updated Cloudflare Proxy for ${dom.domain}`);
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                            dom.cloudflareProxied
                              ? 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400'
                              : 'border-slate-200 dark:border-slate-700 text-slate-500'
                          }`}
                        >
                          <Cloud className="w-3.5 h-3.5" />
                          {dom.cloudflareProxied ? 'CF Proxied' : 'DNS Only'}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setDomains((prev) =>
                              prev.map((d) => (d.id === dom.id ? { ...d, ssl: 'Active' } : d))
                            );
                            notify(`Issued AutoSSL for ${dom.domain}`);
                          }}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold ${
                            dom.ssl === 'Active'
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : 'bg-indigo-600 text-white'
                          }`}
                        >
                          <Lock className="w-3.5 h-3.5" />
                          {dom.ssl === 'Active' ? 'SSL Active' : 'Issue SSL'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB 4: PLANS & QUOTAS */}
            {tab === 'plans' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {plansConfig.map((plan) => (
                  <div key={plan.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 shadow-sm">
                    <div className="flex items-center justify-between">
                      <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">{plan.name}</h3>
                      <HardDrive className="w-5 h-5 text-indigo-500" />
                    </div>
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-500 mb-1">Monthly Price (USD)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={plan.monthlyPrice}
                          onChange={(e) =>
                            setPlansConfig((prev) =>
                              prev.map((p) => (p.id === plan.id ? { ...p, monthlyPrice: Number(e.target.value) } : p))
                            )
                          }
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-500 mb-1">Disk Quota</label>
                        <input
                          type="text"
                          value={plan.diskLabel}
                          onChange={(e) =>
                            setPlansConfig((prev) =>
                              prev.map((p) => (p.id === plan.id ? { ...p, diskLabel: e.target.value } : p))
                            )
                          }
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-500 mb-1">Daily Hits Cap</label>
                        <input
                          type="text"
                          value={plan.dailyHitsLabel}
                          onChange={(e) =>
                            setPlansConfig((prev) =>
                              prev.map((p) => (p.id === plan.id ? { ...p, dailyHitsLabel: e.target.value } : p))
                            )
                          }
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => notify(`Saved ${plan.name} configuration`)}
                      className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
                    >
                      Save Plan Config
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* TAB 5: SUPPORT TICKETS */}
            {tab === 'tickets' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-5 space-y-2.5">
                  {tickets.map((t) => {
                    const active = activeTicket?.id === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSelectedTicketId(t.id)}
                        className={`w-full text-left rounded-2xl border p-4 transition space-y-1.5 ${
                          active
                            ? 'bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-500 shadow-sm'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{t.id}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full font-bold capitalize ${
                              t.status === 'resolved'
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : t.priority === 'high'
                                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {t.status.replace('_', ' ')}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-slate-900 dark:text-white">{t.subject}</p>
                        <p className="text-xs text-slate-500">{t.userEmail} &bull; {t.updatedAt}</p>
                      </button>
                    );
                  })}
                </div>

                {activeTicket && (
                  <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                      <div>
                        <span className="text-xs font-mono font-bold text-indigo-500">{activeTicket.id} &bull; {activeTicket.category}</span>
                        <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">{activeTicket.subject}</h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setTickets((prev) =>
                            prev.map((t) => (t.id === activeTicket.id ? { ...t, status: 'resolved', updatedAt: 'Just now' } : t))
                          );
                          notify(`${activeTicket.id} marked as resolved`);
                        }}
                        className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                      >
                        Mark Resolved
                      </button>
                    </div>

                    <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                      {activeTicket.messages.map((m, i) => (
                        <div
                          key={i}
                          className={`rounded-2xl p-3.5 text-xs sm:text-sm ${
                            m.sender === 'admin'
                              ? 'bg-indigo-600 text-white ml-6'
                              : 'bg-slate-100 dark:bg-slate-950 text-slate-800 dark:text-slate-200 mr-6'
                          }`}
                        >
                          <p>{m.text}</p>
                          <p className={`text-[10px] mt-1.5 ${m.sender === 'admin' ? 'text-indigo-200' : 'text-slate-400'}`}>
                            {m.sender === 'admin' ? 'Admin Support' : activeTicket.userEmail} &bull; {m.time}
                          </p>
                        </div>
                      ))}
                    </div>

                    <form onSubmit={handleSendReply} className="flex gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <input
                        type="text"
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        placeholder="Write a reply to the customer..."
                        className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold"
                      >
                        <Send className="w-4 h-4" />
                        Reply
                      </button>
                    </form>
                  </div>
                )}
              </div>
            )}

            {/* TAB 6: BLOGS CMS */}
            {tab === 'blogs' && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4 shadow-sm">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900 dark:text-white">Blogs Content Manager</h2>
                    <p className="text-xs text-slate-500">Manage tutorials &amp; guides shown on /blogs/.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddBlogModal(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Post
                  </button>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {blogs.map((post) => (
                    <div key={post.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-bold uppercase text-indigo-600 dark:text-indigo-400">{post.category}</span>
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
                        <p className="text-xs text-slate-500">{post.views.toLocaleString()} views &bull; Updated {post.updatedAt}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setBlogs((prev) =>
                              prev.map((b) =>
                                b.id === post.id ? { ...b, status: b.status === 'published' ? 'draft' : 'published' } : b
                              )
                            );
                            notify(`Updated publish status for "${post.title}"`);
                          }}
                          className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                        >
                          {post.status === 'published' ? 'Move to Draft' : 'Publish'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setBlogs((prev) => prev.filter((b) => b.id !== post.id));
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

            {/* TAB 7: PLATFORM SETTINGS */}
            {tab === 'settings' && (
              <form
                onSubmit={handleSaveSettings}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 space-y-6 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5 text-emerald-500" />
                      Global Platform &amp; Security Settings
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">Configure authentication, maintenance state, and brand contacts.</p>
                  </div>
                  <button
                    type="button"
                    onClick={handleResetDemo}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Reset Demo Data
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Platform Name</label>
                    <input
                      type="text"
                      value={platformSettings.brandName}
                      onChange={(e) => setPlatformSettings({ ...platformSettings, brandName: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Support Email</label>
                    <input
                      type="email"
                      value={platformSettings.supportEmail}
                      onChange={(e) => setPlatformSettings({ ...platformSettings, supportEmail: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Google OAuth Client ID (for Sign in with Google)
                    </label>
                    <input
                      type="text"
                      value={platformSettings.googleClientId}
                      onChange={(e) => setPlatformSettings({ ...platformSettings, googleClientId: e.target.value })}
                      placeholder="1234567890-abcdefg.apps.googleusercontent.com"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-3 pt-2">
                  {[
                    { key: 'allowRegistrations', label: 'Allow New Sign-Ups', desc: 'Enable or pause public account registrations.' },
                    { key: 'requireEmailVerification', label: 'Require Email Verification', desc: 'Verify email ownership before provisioning domains.' },
                    { key: 'maintenanceMode', label: 'Maintenance Mode Banner', desc: 'Display a scheduled maintenance alert across customer portals.' },
                  ].map((toggle) => {
                    const checked = platformSettings[toggle.key as keyof typeof platformSettings] as boolean;
                    return (
                      <label
                        key={toggle.key}
                        className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 cursor-pointer"
                      >
                        <div>
                          <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                            {toggle.key === 'maintenanceMode' && <AlertTriangle className="w-4 h-4 text-amber-500" />}
                            {toggle.label}
                          </p>
                          <p className="text-xs text-slate-500">{toggle.desc}</p>
                        </div>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => setPlatformSettings({ ...platformSettings, [toggle.key]: e.target.checked })}
                          className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                        />
                      </label>
                    );
                  })}
                </div>

                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold shadow-lg shadow-indigo-600/25 transition"
                >
                  <Activity className="w-4 h-4" />
                  Save Platform Settings
                </button>
              </form>
            )}
          </div>
        </div>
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
              <select
                value={newUserForm.plan}
                onChange={(e) => setNewUserForm({ ...newUserForm, plan: e.target.value as PlanTier })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              >
                <option value="Free Forever">Free Forever</option>
                <option value="Super Cloud">Super Cloud</option>
                <option value="Business Turbo">Business Turbo</option>
              </select>
              <button type="submit" className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold">
                Provision Account
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Add Blog Post Modal */}
      {showAddBlogModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Publish New Blog Post</h2>
              <button type="button" onClick={() => setShowAddBlogModal(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddBlog} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Article Title"
                value={newBlogForm.title}
                onChange={(e) => setNewBlogForm({ ...newBlogForm, title: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              />
              <select
                value={newBlogForm.category}
                onChange={(e) => setNewBlogForm({ ...newBlogForm, category: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              >
                <option>Getting Started</option>
                <option>Domains &amp; DNS</option>
                <option>WordPress &amp; Apps</option>
                <option>Databases &amp; PHP</option>
              </select>
              <textarea
                rows={3}
                placeholder="Short summary..."
                value={newBlogForm.summary}
                onChange={(e) => setNewBlogForm({ ...newBlogForm, summary: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              />
              <button type="submit" className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold">
                Publish Article
              </button>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
