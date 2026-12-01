'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  MessageSquare,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { AdminTicket } from './adminData';

interface SupportDeskPanelProps {
  tickets: AdminTicket[];
  setTickets: React.Dispatch<React.SetStateAction<AdminTicket[]>>;
  search: string;
  onNotify: (msg: string) => void;
}

const CANNED_REPLIES = [
  {
    label: 'DNS Propagation',
    text: 'Please allow 15 minutes to 24 hours for global DNS propagation to complete after updating your records.',
  },
  {
    label: 'Cloudflare Strict SSL',
    text: 'Ensure your origin AutoSSL certificate is active before switching Cloudflare SSL/TLS mode to Full (Strict).',
  },
  {
    label: 'Upgrade Migration',
    text: 'Upgrading to Super Cloud or Business Turbo migrates all your files, domains, and MySQL databases automatically with zero downtime.',
  },
];

export function SupportDeskPanel({ tickets, setTickets, search, onNotify }: SupportDeskPanelProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'in_progress' | 'resolved' | 'high'>('all');
  const [selectedId, setSelectedId] = useState<string>(tickets[0]?.id || '');
  const [replyText, setReplyText] = useState('');
  const [showNewModal, setShowNewModal] = useState(false);
  const [newTicket, setNewTicket] = useState({
    subject: '',
    userEmail: '',
    category: 'DNS & Domains' as AdminTicket['category'],
    priority: 'medium' as AdminTicket['priority'],
    message: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter((t) => {
      const qOk =
        !q ||
        t.id.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        t.userEmail.toLowerCase().includes(q);
      if (!qOk) return false;
      if (statusFilter === 'high') return t.priority === 'high';
      if (statusFilter === 'all') return true;
      return t.status === statusFilter;
    });
  }, [tickets, search, statusFilter]);

  const activeTicket = filtered.find((t) => t.id === selectedId) || filtered[0] || tickets[0];

  const openCount = tickets.filter((t) => t.status === 'open').length;
  const progressCount = tickets.filter((t) => t.status === 'in_progress').length;
  const resolvedCount = tickets.filter((t) => t.status === 'resolved').length;
  const highCount = tickets.filter((t) => t.priority === 'high' && t.status !== 'resolved').length;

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
    onNotify(`Reply delivered on ${activeTicket.id}`);
  };

  const handleCreateTicket = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTicket.subject.trim() || !newTicket.userEmail.includes('@')) return;
    const id = `TKT-${Math.floor(4830 + Math.random() * 900)}`;
    const created: AdminTicket = {
      id,
      subject: newTicket.subject.trim(),
      userEmail: newTicket.userEmail.trim(),
      category: newTicket.category,
      priority: newTicket.priority,
      status: 'open',
      updatedAt: 'Just now',
      messages: [
        {
          sender: 'user',
          text: newTicket.message.trim() || 'Ticket opened by administrator.',
          time: 'Just now',
        },
      ],
    };
    setTickets((prev) => [created, ...prev]);
    setSelectedId(created.id);
    setNewTicket({ subject: '', userEmail: '', category: 'DNS & Domains', priority: 'medium', message: '' });
    setShowNewModal(false);
    onNotify(`Created support ticket ${created.id}`);
  };

  return (
    <div className="space-y-5">
      {/* Top Helpdesk Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[
          { label: 'Open Queue', value: openCount, icon: MessageSquare, color: 'text-amber-500 bg-amber-500/10' },
          { label: 'In Progress', value: progressCount, icon: Clock, color: 'text-indigo-500 bg-indigo-500/10' },
          { label: 'Resolved', value: resolvedCount, icon: CheckCircle2, color: 'text-emerald-500 bg-emerald-500/10' },
          { label: 'High Priority', value: highCount, icon: AlertCircle, color: 'text-rose-500 bg-rose-500/10' },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between shadow-sm"
          >
            <div>
              <p className="text-[11px] font-semibold text-slate-500">{stat.label}</p>
              <p className="text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">{stat.value}</p>
            </div>
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${stat.color}`}>
              <stat.icon className="w-4 h-4" />
            </div>
          </div>
        ))}
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'all', label: 'All Tickets' },
            { id: 'open', label: 'Open' },
            { id: 'in_progress', label: 'In Progress' },
            { id: 'resolved', label: 'Resolved' },
            { id: 'high', label: 'High Priority' },
          ].map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStatusFilter(pill.id as typeof statusFilter)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                statusFilter === pill.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowNewModal(true)}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          New Ticket
        </button>
      </div>

      {/* Split-Pane Helpdesk Inbox */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 space-y-2.5">
          {filtered.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
              No tickets match this filter.
            </div>
          ) : (
            filtered.map((t) => {
              const active = activeTicket?.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedId(t.id)}
                  className={`w-full text-left rounded-2xl border p-4 transition space-y-2 relative overflow-hidden ${
                    active
                      ? 'bg-indigo-50/85 dark:bg-indigo-950/40 border-indigo-500 shadow-md'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-indigo-400/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{t.id}</span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
                        {t.category}
                      </span>
                    </div>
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
                  <p className="text-sm font-bold text-slate-900 dark:text-white leading-snug">{t.subject}</p>
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="truncate">{t.userEmail}</span>
                    <span className="shrink-0">{t.updatedAt}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {activeTicket && (
          <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-mono font-bold text-indigo-500">{activeTicket.id}</span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold">
                    {activeTicket.category}
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">{activeTicket.subject}</h2>
                <p className="text-xs text-slate-500">Customer: {activeTicket.userEmail}</p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <select
                  value={activeTicket.priority}
                  onChange={(e) => {
                    const nextPriority = e.target.value as AdminTicket['priority'];
                    setTickets((prev) =>
                      prev.map((t) => (t.id === activeTicket.id ? { ...t, priority: nextPriority } : t))
                    );
                    onNotify(`${activeTicket.id} priority set to ${nextPriority}`);
                  }}
                  aria-label="Ticket priority"
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-semibold capitalize"
                >
                  <option value="high">High Priority</option>
                  <option value="medium">Medium Priority</option>
                  <option value="low">Low Priority</option>
                </select>

                {activeTicket.status === 'resolved' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setTickets((prev) =>
                        prev.map((t) => (t.id === activeTicket.id ? { ...t, status: 'open', updatedAt: 'Just now' } : t))
                      );
                      onNotify(`Reopened ${activeTicket.id}`);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reopen
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTickets((prev) =>
                        prev.map((t) => (t.id === activeTicket.id ? { ...t, status: 'resolved', updatedAt: 'Just now' } : t))
                      );
                      onNotify(`${activeTicket.id} marked as resolved`);
                    }}
                    className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Resolve
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
              {activeTicket.messages.map((m, i) => (
                <div
                  key={i}
                  className={`rounded-2xl p-3.5 text-xs sm:text-sm ${
                    m.sender === 'admin'
                      ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white ml-4 sm:ml-8 shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-950 border border-slate-200/70 dark:border-slate-800 text-slate-800 dark:text-slate-200 mr-4 sm:mr-8'
                  }`}
                >
                  <p className="leading-relaxed">{m.text}</p>
                  <p className={`text-[10px] mt-1.5 ${m.sender === 'admin' ? 'text-indigo-100' : 'text-slate-400'}`}>
                    {m.sender === 'admin' ? 'Admin Support' : activeTicket.userEmail} &bull; {m.time}
                  </p>
                </div>
              ))}
            </div>

            {/* Canned Quick Replies */}
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 mr-1">
                <Sparkles className="w-3 h-3 text-indigo-500" />
                Quick Reply:
              </span>
              {CANNED_REPLIES.map((canned) => (
                <button
                  key={canned.label}
                  type="button"
                  onClick={() => setReplyText(canned.text)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 text-[11px] font-semibold text-slate-700 dark:text-slate-300 transition"
                >
                  {canned.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleSendReply} className="flex gap-2">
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
                Send
              </button>
            </form>
          </div>
        )}
      </div>

      {/* New Ticket Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">Create Support Ticket</h3>
              <button type="button" onClick={() => setShowNewModal(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateTicket} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Ticket Subject"
                value={newTicket.subject}
                onChange={(e) => setNewTicket({ ...newTicket, subject: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              />
              <input
                type="email"
                required
                placeholder="Customer Email"
                value={newTicket.userEmail}
                onChange={(e) => setNewTicket({ ...newTicket, userEmail: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={newTicket.category}
                  onChange={(e) => setNewTicket({ ...newTicket, category: e.target.value as AdminTicket['category'] })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm"
                >
                  <option value="DNS & Domains">DNS &amp; Domains</option>
                  <option value="Billing & Upgrade">Billing &amp; Upgrade</option>
                  <option value="WordPress & PHP">WordPress &amp; PHP</option>
                  <option value="Abuse Report">Abuse Report</option>
                </select>
                <select
                  value={newTicket.priority}
                  onChange={(e) => setNewTicket({ ...newTicket, priority: e.target.value as AdminTicket['priority'] })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm"
                >
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
              <textarea
                rows={3}
                placeholder="Initial message..."
                value={newTicket.message}
                onChange={(e) => setNewTicket({ ...newTicket, message: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm"
              />
              <button type="submit" className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold">
                Create Ticket
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
