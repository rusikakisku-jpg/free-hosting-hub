'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Bell,
  BookOpen,
  CheckCircle2,
  Cloud,
  Crown,
  Download,
  Edit3,
  Eye,
  Globe,
  HardDrive,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { Logo } from '@/components/Logo';
import { useTheme } from '@/components/ThemeProvider';
import { AdminCharts, AdminDonutBreakdown } from './AdminCharts';
import { TinyMceEditor } from './TinyMceEditor';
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
  useSiteStore,
} from '@/lib/siteStore';

type AdminTab = 'overview' | 'users' | 'domains' | 'plans' | 'tickets' | 'blogs' | 'settings';

const GRADIENT_OPTIONS = [
  { label: 'Indigo → Cyan', value: 'from-indigo-600 via-blue-600 to-cyan-500' },
  { label: 'Emerald → Teal', value: 'from-emerald-600 via-teal-600 to-cyan-500' },
  { label: 'Amber → Rose', value: 'from-amber-500 via-orange-600 to-rose-600' },
  { label: 'Purple → Blue', value: 'from-purple-600 via-indigo-600 to-blue-600' },
  { label: 'Rose → Indigo', value: 'from-rose-600 via-pink-600 to-indigo-600' },
];

export function AdminDashboard() {
  const { theme, toggleTheme } = useTheme();
  const { store, updateStore, mounted } = useSiteStore();

  const [unlocked, setUnlocked] = useState(true);
  const [adminName, setAdminName] = useState('Super Admin');
  const [adminEmailInput, setAdminEmailInput] = useState('admin@freehostinghub.com');

  const [tab, setTab] = useState<AdminTab>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [showNotifs, setShowNotifs] = useState(false);

  // Users & Accounts state
  const [users, setUsers] = useState<AdminUser[]>(initialUsers);
  const [userFilter, setUserFilter] = useState<'all' | AccountStatus>('all');
  const [planFilter, setPlanFilter] = useState<'all' | PlanTier>('all');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const [newUserForm, setNewUserForm] = useState({
    name: '',
    email: '',
    domain: '',
    plan: 'Free Forever' as PlanTier,
    country: 'India',
  });

  // Domains & Clusters & Tickets
  const [domains, setDomains] = useState<AdminDomain[]>(initialDomains);
  const [clusters, setClusters] = useState<ServerCluster[]>(initialClusters);
  const [tickets, setTickets] = useState<AdminTicket[]>(initialTickets);
  const [selectedTicketId, setSelectedTicketId] = useState<string>(initialTickets[0].id);
  const [replyText, setReplyText] = useState('');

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
    try {
      const savedLock = localStorage.getItem('fhh_admin_unlocked');
      if (savedLock === 'false') setUnlocked(false);
      const savedUsers = localStorage.getItem('fhh_admin_users');
      if (savedUsers) setUsers(JSON.parse(savedUsers));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const notify = (msg: string) => {
    setToast(msg);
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

  const filteredDomains = useMemo(() => {
    const q = search.trim().toLowerCase();
    return domains.filter((d) => !q || d.domain.toLowerCase().includes(q) || d.ownerEmail.toLowerCase().includes(q));
  }, [domains, search]);

  const activeTicket = tickets.find((t) => t.id === selectedTicketId) || tickets[0];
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
    const header = 'ID,Name,Email,Domain,Plan,Status,DiskUsedMB,BandwidthGB,Country,Joined\n';
    const rows = users
      .map(
        (u) =>
          `${u.id},"${u.name}",${u.email},${u.domain},${u.plan},${u.status},${u.diskUsedMb},${u.bandwidthGb},"${u.country}",${u.joinedAt}`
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
      return {
        ...prev,
        blogs: exists ? prev.blogs.map((b) => (b.id === finalized.id ? finalized : b)) : [finalized, ...prev.blogs],
      };
    });

    setEditingBlog(null);
    notify(`Saved "${finalized.title}" — live on /blogs/!`);
  };

  const handleSavePlan = (planId: string) => {
    const target = draftPlans.find((p) => p.id === planId);
    if (!target) return;
    updateStore((prev) => ({
      ...prev,
      plans: prev.plans.map((p) => (p.id === planId ? target : p)),
    }));
    notify(`Saved ${target.name} — synced live to Home & Pricing pages!`);
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    updateStore((prev) => ({
      ...prev,
      settings: draftSettings,
    }));
    notify('Global settings saved — synced live across the main site!');
  };

  const handleResetDemo = () => {
    const fresh = resetSiteStore();
    setDraftPlans(fresh.plans);
    setDraftSettings(fresh.settings);
    setUsers(initialUsers);
    setDomains(initialDomains);
    setClusters(initialClusters);
    setTickets(initialTickets);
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

  if (!mounted) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-sm font-semibold text-slate-500 animate-pulse">Loading Admin Console...</div>
      </div>
    );
  }

  if (!unlocked) {
    return (
      <section className="fixed inset-0 z-50 bg-slate-50 dark:bg-slate-950 bg-grid-pattern flex items-center justify-center p-4 overflow-y-auto">
        <div className="max-w-md w-full rounded-3xl glass-card p-6 sm:p-8 shadow-2xl space-y-5 text-center">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/30">
            <Shield className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">Admin Console Locked</h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Sign in to manage Free Hosting Hub users, plans, TinyMCE blogs, and site settings.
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
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            <Link href="/" className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
              &larr; Return to Public Website
            </Link>
          </div>
        </div>
      </section>
    );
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
              onClick={() => {
                setUnlocked(false);
                try {
                  localStorage.setItem('fhh_admin_unlocked', 'false');
                } catch {
                  // Ignore
                }
              }}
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
                onClick={() => {
                  setUnlocked(false);
                  setMobileMenuOpen(false);
                }}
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
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Synced Live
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
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[
                  {
                    label: 'Total Accounts',
                    value: '451,950',
                    delta: `${activeUsersCount} active in console`,
                    icon: Users,
                    grad: 'from-indigo-600 to-blue-600',
                  },
                  {
                    label: 'Hosted Domains',
                    value: '518,420',
                    delta: `${domains.length} tracked live`,
                    icon: Globe,
                    grad: 'from-cyan-500 to-sky-600',
                  },
                  {
                    label: 'Monthly Revenue',
                    value: '$36,950',
                    delta: '+18.4% MoM growth',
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
                  <AdminCharts />
                </div>
                <div className="xl:col-span-5">
                  <AdminDonutBreakdown
                    freeCount={freeUsersCount}
                    superCount={superUsersCount}
                    businessCount={businessUsersCount}
                  />
                </div>
              </div>

              {/* Cluster Health */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                    <Server className="w-4 h-4 text-indigo-500" />
                    Global Server Cluster Health
                  </h2>
                  <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">4 Nodes Online</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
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
                            setClusters((prev) =>
                              prev.map((c) =>
                                c.id === cl.id
                                  ? { ...c, status: c.status === 'operational' ? 'maintenance' : 'operational' }
                                  : c
                              )
                            );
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
                        <div className="min-w-0">
                          <p className="font-bold text-sm text-slate-900 dark:text-white truncate">{u.name}</p>
                          <p className="text-xs text-slate-500 truncate">{u.email}</p>
                        </div>
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold capitalize shrink-0 ${statusBadge(u.status)}`}>
                          {u.status}
                        </span>
                      </div>

                      <p className="text-xs font-mono text-indigo-600 dark:text-indigo-400 break-all">{u.domain}</p>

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
                      <th className="py-3 px-3 font-bold">Primary Domain</th>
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
                            <p className="font-bold text-slate-900 dark:text-white">{u.name}</p>
                            <p className="text-xs text-slate-500">{u.email} &bull; {u.country}</p>
                          </td>
                          <td className="py-3.5 px-3 font-mono text-xs text-indigo-600 dark:text-indigo-400">{u.domain}</td>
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
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">Hosted Domains &amp; TLS Registry</h2>
                <span className="text-xs text-slate-500">{filteredDomains.length} domains</span>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredDomains.map((dom) => (
                  <div key={dom.id} className="py-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-sm text-slate-900 dark:text-white break-all">{dom.domain}</span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold">
                          {dom.type}
                        </span>
                        <span className="text-[11px] text-slate-500">&bull; {dom.cluster}</span>
                      </div>
                      <p className="text-xs text-slate-500 truncate">Owner: {dom.ownerEmail}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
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

          {/* TAB 4: PROFESSIONAL PLANS & QUOTAS (SYNCED TO MAIN SITE) */}
          {tab === 'plans' && (
            <div className="space-y-4">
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
                      <p className="text-xs text-slate-500 truncate">{t.userEmail} &bull; {t.updatedAt}</p>
                    </button>
                  );
                })}
              </div>

              {activeTicket && (
                <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                    <div>
                      <span className="text-xs font-mono font-bold text-indigo-500">{activeTicket.id} &bull; {activeTicket.category}</span>
                      <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">{activeTicket.subject}</h2>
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
                            ? 'bg-indigo-600 text-white ml-4 sm:ml-6'
                            : 'bg-slate-100 dark:bg-slate-950 text-slate-800 dark:text-slate-200 mr-4 sm:mr-6'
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
                      className="flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-semibold shrink-0"
                    >
                      <Send className="w-4 h-4" />
                      Reply
                    </button>
                  </form>
                </div>
              )}
            </div>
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
                        onChange={(e) => setEditingBlog({ ...editingBlog, title: e.target.value })}
                        placeholder="e.g. How to Deploy WordPress with Cloudflare Free SSL"
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-4 py-2.5 text-sm font-semibold"
                      />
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
                              updateStore((prev) => ({
                                ...prev,
                                blogs: prev.blogs.map((b) =>
                                  b.id === post.id
                                    ? { ...b, status: b.status === 'published' ? 'draft' : 'published' }
                                    : b
                                ),
                              }));
                              notify(`Updated publish status for "${post.title}"`);
                            }}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                          >
                            {post.status === 'published' ? 'Draft' : 'Publish'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              updateStore((prev) => ({
                                ...prev,
                                blogs: prev.blogs.filter((b) => b.id !== post.id),
                              }));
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

          {/* TAB 7: PROFESSIONAL PLATFORM SETTINGS (SYNCED TO MAIN SITE) */}
          {tab === 'settings' && (
            <form
              onSubmit={handleSaveSettings}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-7 space-y-6 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div>
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-emerald-500" />
                    Global Platform &amp; Site Sync Settings
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Any updates saved here automatically apply across the main website, contact page, and Google Login.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleResetDemo}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Reset All Defaults
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Brand Name</label>
                  <input
                    type="text"
                    value={draftSettings.brandName}
                    onChange={(e) => setDraftSettings({ ...draftSettings, brandName: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Support Email</label>
                  <input
                    type="email"
                    value={draftSettings.supportEmail}
                    onChange={(e) => setDraftSettings({ ...draftSettings, supportEmail: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Site Tagline</label>
                  <input
                    type="text"
                    value={draftSettings.tagline}
                    onChange={(e) => setDraftSettings({ ...draftSettings, tagline: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Google OAuth Client ID (Sign in with Google)
                  </label>
                  <input
                    type="text"
                    value={draftSettings.googleClientId}
                    onChange={(e) => setDraftSettings({ ...draftSettings, googleClientId: e.target.value })}
                    placeholder="1234567890-abcdefg.apps.googleusercontent.com"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-2">
                <label className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 cursor-pointer">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">Allow New Account Sign-Ups</p>
                    <p className="text-xs text-slate-500">Enable or pause public account creation on /login/.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draftSettings.allowRegistrations}
                    onChange={(e) => setDraftSettings({ ...draftSettings, allowRegistrations: e.target.checked })}
                    className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 shrink-0"
                  />
                </label>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                  <label className="flex items-center justify-between gap-4 cursor-pointer">
                    <div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-500" />
                        Live Maintenance Mode Banner
                      </p>
                      <p className="text-xs text-slate-500">Shows an alert banner on the main public website.</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={draftSettings.maintenanceMode}
                      onChange={(e) => setDraftSettings({ ...draftSettings, maintenanceMode: e.target.checked })}
                      className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 shrink-0"
                    />
                  </label>
                  {draftSettings.maintenanceMode && (
                    <input
                      type="text"
                      value={draftSettings.maintenanceMessage}
                      onChange={(e) => setDraftSettings({ ...draftSettings, maintenanceMessage: e.target.value })}
                      className="w-full rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/30 px-3 py-2 text-xs"
                    />
                  )}
                </div>
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold shadow-lg shadow-indigo-600/25 transition"
              >
                <Activity className="w-4 h-4" />
                Save &amp; Sync Settings
              </button>
            </form>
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
