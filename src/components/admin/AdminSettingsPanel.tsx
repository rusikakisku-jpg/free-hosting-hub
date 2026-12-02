'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Cloud,
  CreditCard,
  Download,
  Globe,
  Lock,
  Mail,
  Megaphone,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { SiteSettingsState } from '@/lib/siteStore';

interface AdminSettingsPanelProps {
  draftSettings: SiteSettingsState;
  setDraftSettings: React.Dispatch<React.SetStateAction<SiteSettingsState>>;
  onSave: (e: React.FormEvent) => void;
  onResetDefaults: () => void;
  onNotify: (msg: string) => void;
  emailProviderReady?: boolean;
}

type SettingsSection = 'brand' | 'infrastructure' | 'quotas' | 'auth' | 'smtp';

export function AdminSettingsPanel({
  draftSettings,
  setDraftSettings,
  onSave,
  onResetDefaults,
  onNotify,
  emailProviderReady = false,
}: AdminSettingsPanelProps) {
  const [section, setSection] = useState<SettingsSection>('brand');

  const exportConfigJson = () => {
    const blob = new Blob([JSON.stringify(draftSettings, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'free-hosting-hub-settings.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Exported complete hosting configuration JSON.');
  };

  const tabs: { id: SettingsSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'brand', label: 'Brand & Contact', icon: Globe },
    { id: 'infrastructure', label: 'Hosting & MOFH', icon: Server },
    { id: 'quotas', label: 'Quotas & Security', icon: Lock },
    { id: 'auth', label: 'Auth & Billing', icon: CreditCard },
    { id: 'smtp', label: 'SMTP & Banners', icon: Mail },
  ];

  return (
    <form
      onSubmit={onSave}
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-7 space-y-6 shadow-sm"
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
        <div>
          <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-500" />
            Free Hosting Service Configuration Center
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure infrastructure, MOFH/cPanel endpoints, free tier quotas, Cloudflare SSL, SMTP, and live site sync.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={exportConfigJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
          <button
            type="button"
            onClick={onResetDefaults}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reset Defaults
          </button>
        </div>
      </div>

      {/* Category Sub-Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-100 dark:border-slate-800 pb-3">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSection(t.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
              section === t.id
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <t.icon className="w-3.5 h-3.5" />
            {t.label}
          </button>
        ))}
      </div>

      {/* SECTION 1: BRAND & CONTACT */}
      {section === 'brand' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Platform Brand Name</label>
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
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Abuse / DMCA Email</label>
            <input
              type="email"
              value={draftSettings.abuseEmail}
              onChange={(e) => setDraftSettings({ ...draftSettings, abuseEmail: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Billing Email</label>
            <input
              type="email"
              value={draftSettings.billingEmail}
              onChange={(e) => setDraftSettings({ ...draftSettings, billingEmail: e.target.value })}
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
        </div>
      )}

      {/* SECTION 2: HOSTING INFRASTRUCTURE & MOFH / CPANEL */}
      {section === 'infrastructure' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Provisioning Backend
            </label>
            <select
              value={draftSettings.hostingBackend}
              onChange={(e) =>
                setDraftSettings({
                  ...draftSettings,
                  hostingBackend: e.target.value as SiteSettingsState['hostingBackend'],
                })
              }
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
            >
              <option value="MyOwnFreeHost (MOFH)">MyOwnFreeHost (MOFH)</option>
              <option value="cPanel / WHM">cPanel / WHM</option>
              <option value="DirectAdmin">DirectAdmin</option>
              <option value="Custom API">Custom API</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Reseller / API Username
            </label>
            <input
              type="text"
              value={draftSettings.mofhApiUsername}
              onChange={(e) => setDraftSettings({ ...draftSettings, mofhApiUsername: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Control Panel Host</label>
            <input
              type="text"
              value={draftSettings.controlPanelHost}
              onChange={(e) => setDraftSettings({ ...draftSettings, controlPanelHost: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">FTP Hostname</label>
            <input
              type="text"
              value={draftSettings.ftpHost}
              onChange={(e) => setDraftSettings({ ...draftSettings, ftpHost: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Shared Server IP</label>
            <input
              type="text"
              value={draftSettings.sharedServerIp}
              onChange={(e) => setDraftSettings({ ...draftSettings, sharedServerIp: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">MySQL Hostname</label>
            <input
              type="text"
              value={draftSettings.mysqlHostPrefix}
              onChange={(e) => setDraftSettings({ ...draftSettings, mysqlHostPrefix: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Nameserver 1</label>
            <input
              type="text"
              value={draftSettings.nameserver1}
              onChange={(e) => setDraftSettings({ ...draftSettings, nameserver1: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Nameserver 2</label>
            <input
              type="text"
              value={draftSettings.nameserver2}
              onChange={(e) => setDraftSettings({ ...draftSettings, nameserver2: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Default PHP Version</label>
            <select
              value={draftSettings.defaultPhpVersion}
              onChange={(e) =>
                setDraftSettings({
                  ...draftSettings,
                  defaultPhpVersion: e.target.value as SiteSettingsState['defaultPhpVersion'],
                })
              }
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
            >
              <option value="8.3">PHP 8.3 (Recommended)</option>
              <option value="8.2">PHP 8.2</option>
              <option value="8.1">PHP 8.1</option>
              <option value="7.4">PHP 7.4 (Legacy)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Max Free Accounts Per User
            </label>
            <input
              type="number"
              min={1}
              max={10}
              value={draftSettings.maxFreeAccountsPerUser}
              onChange={(e) => setDraftSettings({ ...draftSettings, maxFreeAccountsPerUser: Number(e.target.value) })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Free Subdomain Extensions (comma-separated)
            </label>
            <input
              type="text"
              value={draftSettings.freeSubdomainList}
              onChange={(e) => setDraftSettings({ ...draftSettings, freeSubdomainList: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
        </div>
      )}

      {/* SECTION 3: QUOTAS, SSL, CLOUDFLARE & ANTI-ABUSE */}
      {section === 'quotas' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Free Disk Quota</label>
              <input
                type="text"
                value={draftSettings.freeDiskQuota}
                onChange={(e) => setDraftSettings({ ...draftSettings, freeDiskQuota: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Free Bandwidth</label>
              <input
                type="text"
                value={draftSettings.freeBandwidthQuota}
                onChange={(e) => setDraftSettings({ ...draftSettings, freeBandwidthQuota: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Daily Hits Limit</label>
              <input
                type="text"
                value={draftSettings.freeDailyHitsLimit}
                onChange={(e) => setDraftSettings({ ...draftSettings, freeDailyHitsLimit: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Max Inodes</label>
              <input
                type="text"
                value={draftSettings.freeInodesLimit}
                onChange={(e) => setDraftSettings({ ...draftSettings, freeInodesLimit: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">MySQL Databases</label>
              <input
                type="text"
                value={draftSettings.freeMysqlDatabases}
                onChange={(e) => setDraftSettings({ ...draftSettings, freeMysqlDatabases: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Max File Size (MB)</label>
              <input
                type="number"
                value={draftSettings.freeMaxFileSizeMb}
                onChange={(e) => setDraftSettings({ ...draftSettings, freeMaxFileSizeMb: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                AutoSSL Provider
              </label>
              <select
                value={draftSettings.autoSslProvider}
                onChange={(e) =>
                  setDraftSettings({
                    ...draftSettings,
                    autoSslProvider: e.target.value as SiteSettingsState['autoSslProvider'],
                  })
                }
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              >
                <option value="Let's Encrypt">Let&apos;s Encrypt (ACME)</option>
                <option value="ZeroSSL">ZeroSSL</option>
                <option value="Cloudflare Origin">Cloudflare Origin CA</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                <Cloud className="w-3.5 h-3.5 text-amber-500" />
                Cloudflare Default TLS Mode
              </label>
              <select
                value={draftSettings.cloudflareSslMode}
                onChange={(e) =>
                  setDraftSettings({
                    ...draftSettings,
                    cloudflareSslMode: e.target.value as SiteSettingsState['cloudflareSslMode'],
                  })
                }
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              >
                <option value="Full (Strict)">Full (Strict)</option>
                <option value="Full">Full</option>
                <option value="Flexible">Flexible</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Cloudflare Turnstile Site Key
            </label>
            <input
              type="text"
              value={draftSettings.turnstileSiteKey || ''}
              onChange={(e) => setDraftSettings({ ...draftSettings, turnstileSiteKey: e.target.value.trim() })}
              placeholder="0x4AAAAAAA..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Captcha turns on only when this site key is saved, the toggle below is enabled and the
              TURNSTILE_SECRET_KEY secret is set in Cloudflare.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { key: 'forceHttpsDefault', label: 'Force HTTPS Redirect', desc: 'Automatically redirect HTTP visitors to HTTPS.' },
              { key: 'cageFsIsolation', label: 'CageFS Account Isolation', desc: 'Isolate each user account in a virtualized filesystem.' },
              { key: 'blockDisposableEmails', label: 'Block Disposable Emails', desc: 'Prevent temporary mail sign-ups to stop abuse.' },
              { key: 'autoSuspendAbuse', label: 'Auto-Suspend Phishing/Malware', desc: 'Automatically quarantine flagged hosting accounts.' },
              { key: 'enableTurnstileCaptcha', label: 'Cloudflare Turnstile Protection', desc: 'Protect signup & login forms from automated bots.' },
            ].map((item) => {
              const checked = Boolean(draftSettings[item.key as keyof SiteSettingsState]);
              return (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 cursor-pointer"
                >
                  <div>
                    <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">{item.label}</p>
                    <p className="text-[11px] text-slate-500">{item.desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setDraftSettings({ ...draftSettings, [item.key]: e.target.checked })}
                    className="w-4 h-4 rounded text-indigo-600 shrink-0"
                  />
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION 4: AUTHENTICATION & BILLING */}
      {section === 'auth' && (
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Google OAuth Client ID (for Sign in with Google on /login/)
            </label>
            <input
              type="text"
              value={draftSettings.googleClientId}
              onChange={(e) => setDraftSettings({ ...draftSettings, googleClientId: e.target.value })}
              placeholder="1234567890-abcdefg.apps.googleusercontent.com"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Default Currency</label>
              <select
                value={draftSettings.billingCurrency}
                onChange={(e) =>
                  setDraftSettings({
                    ...draftSettings,
                    billingCurrency: e.target.value as SiteSettingsState['billingCurrency'],
                  })
                }
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              >
                <option value="USD">USD ($)</option>
                <option value="INR">INR (₹)</option>
                <option value="EUR">EUR (€)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Upgrade Checkout Gateway
              </label>
              <select
                value={draftSettings.paymentGatewayMode}
                onChange={(e) =>
                  setDraftSettings({
                    ...draftSettings,
                    paymentGatewayMode: e.target.value as SiteSettingsState['paymentGatewayMode'],
                  })
                }
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
              >
                <option value="Stripe + Razorpay">Stripe + Razorpay</option>
                <option value="PayPal + Stripe">PayPal + Stripe</option>
                <option value="WHMCS Checkout">WHMCS Checkout</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 cursor-pointer">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">Allow New Sign-Ups</p>
                <p className="text-xs text-slate-500">Enable public account creation on /login/.</p>
              </div>
              <input
                type="checkbox"
                checked={draftSettings.allowRegistrations}
                onChange={(e) => setDraftSettings({ ...draftSettings, allowRegistrations: e.target.checked })}
                className="w-4 h-4 rounded text-indigo-600 shrink-0"
              />
            </label>
            <label className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 cursor-pointer">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">Email Verification</p>
                <p className="text-xs text-slate-500">Require email verification before activation.</p>
              </div>
              <input
                type="checkbox"
                checked={draftSettings.requireEmailVerification}
                onChange={(e) => setDraftSettings({ ...draftSettings, requireEmailVerification: e.target.checked })}
                className="w-4 h-4 rounded text-indigo-600 shrink-0"
              />
            </label>
          </div>
        </div>
      )}

      {/* SECTION 5: SMTP & LIVE SITE BANNERS */}
      {section === 'smtp' && (
        <div className="space-y-4">
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
              emailProviderReady
                ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300'
            }`}
          >
            <span className="font-semibold">
              {emailProviderReady
                ? 'Cloudflare Native Email OTP Delivery Active (Zero 3rd-Party)'
                : 'Enable Email Sending on freehostinghub.com in Cloudflare Dashboard → Email Service'}
            </span>
            <span className="font-mono text-[11px]">
              {emailProviderReady ? 'CF Email Live' : 'Pending Onboard'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">SMTP Host</label>
              <input
                type="text"
                value={draftSettings.smtpHost}
                onChange={(e) => setDraftSettings({ ...draftSettings, smtpHost: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">SMTP Port</label>
              <input
                type="number"
                value={draftSettings.smtpPort}
                onChange={(e) => setDraftSettings({ ...draftSettings, smtpPort: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Sender Email</label>
              <input
                type="email"
                value={draftSettings.smtpFromEmail}
                onChange={(e) => setDraftSettings({ ...draftSettings, smtpFromEmail: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm"
              />
            </div>
          </div>

          <label className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 cursor-pointer">
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">Transactional Welcome &amp; SSL Renewal Alerts</p>
              <p className="text-xs text-slate-500">Send automated provisioning details and SSL expiry alerts.</p>
            </div>
            <input
              type="checkbox"
              checked={draftSettings.enableTransactionalEmails}
              onChange={(e) => setDraftSettings({ ...draftSettings, enableTransactionalEmails: e.target.checked })}
              className="w-4 h-4 rounded text-indigo-600 shrink-0"
            />
          </label>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Megaphone className="w-4 h-4 text-indigo-500" />
                  Live Site Announcement Banner
                </p>
                <p className="text-xs text-slate-500">Show a global promo or PHP/CDN notice bar on the main site.</p>
              </div>
              <input
                type="checkbox"
                checked={draftSettings.showAnnouncement}
                onChange={(e) => setDraftSettings({ ...draftSettings, showAnnouncement: e.target.checked })}
                className="w-4 h-4 rounded text-indigo-600 shrink-0"
              />
            </label>
            {draftSettings.showAnnouncement && (
              <input
                type="text"
                value={draftSettings.announcementText}
                onChange={(e) => setDraftSettings({ ...draftSettings, announcementText: e.target.value })}
                className="w-full rounded-xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50/50 dark:bg-indigo-950/30 px-3 py-2 text-xs"
              />
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-500" />
                  Live Maintenance Mode Banner
                </p>
                <p className="text-xs text-slate-500">Displays a warning banner across all public pages.</p>
              </div>
              <input
                type="checkbox"
                checked={draftSettings.maintenanceMode}
                onChange={(e) => setDraftSettings({ ...draftSettings, maintenanceMode: e.target.checked })}
                className="w-4 h-4 rounded text-indigo-600 shrink-0"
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
      )}

      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-slate-500">All changes sync live with your public Free Hosting Hub site.</span>
        <button
          type="submit"
          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold shadow-lg shadow-indigo-600/25 transition"
        >
          <Save className="w-4 h-4" />
          Save &amp; Sync All Settings
        </button>
      </div>
    </form>
  );
}
