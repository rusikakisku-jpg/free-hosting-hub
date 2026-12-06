'use client';

import { useEffect, useState } from 'react';

/**
 * One source for plan prices and features on the whole website.
 *  - Paid plans (name, websites, storage, databases, prices): Admin → Payments → "Paid plans & prices".
 *  - Free plan: the server's real free limits.
 * Read from GET /api/public/plans (no sign-in). Until it answers, the same defaults as the server are shown.
 * Every page (home, pricing, dashboard Plans, Create Website) builds its text with the helpers below, so the
 * numbers and wording are always identical.
 */

export type Currency = 'INR' | 'USD';

export interface PaidPlanInfo {
  id: string;
  name: string;
  sites: number;
  diskMb: number;
  databases: number;
  prices: Record<Currency, { 1: number; 12: number }>;
}

export interface PriceDisplay {
  /** both = INR and USD shown; INR / USD = only that currency. */
  mode: 'both' | Currency;
  /** Currency shown first (big). */
  primary: Currency;
}

export interface PublicPlans {
  paymentsOn: boolean;
  display: PriceDisplay;
  free: { sites: number; diskMb: number; databases: number };
  plans: PaidPlanInfo[];
  loaded: boolean;
}

// Same values as the server defaults (worker.js BILLING_DEFAULTS and the free package).
export const DEFAULT_PUBLIC_PLANS: PublicPlans = {
  paymentsOn: false,
  display: { mode: 'both', primary: 'INR' },
  free: { sites: 1, diskMb: 5120, databases: 1 },
  plans: [
    { id: 'starter', name: 'Starter', sites: 3, diskMb: 10240, databases: 5, prices: { INR: { 1: 49, 12: 499 }, USD: { 1: 1.99, 12: 19.99 } } },
    { id: 'pro', name: 'Pro', sites: 10, diskMb: 30720, databases: 20, prices: { INR: { 1: 99, 12: 999 }, USD: { 1: 3.99, 12: 39.99 } } },
  ],
  loaded: false,
};

export const gb = (mb: number) => {
  const v = mb / 1024;
  return Number.isInteger(v) ? `${v} GB` : `${v.toFixed(1)} GB`;
};

export function formatMoney(currency: Currency, value: number) {
  return currency === 'INR' ? `₹${Math.round(value).toLocaleString('en-IN')}` : `$${Number(value).toFixed(2)}`;
}

/** Currencies to show, first = big price. */
export function displayCurrencies(display: PriceDisplay): Currency[] {
  if (display.mode !== 'both') return [display.mode];
  return display.primary === 'USD' ? ['USD', 'INR'] : ['INR', 'USD'];
}

/** Price text in every shown currency, e.g. "₹49 / $1.99". */
export function priceInAll(display: PriceDisplay, prices: Record<Currency, number>) {
  return displayCurrencies(display)
    .map((c) => formatMoney(c, prices[c]))
    .join(' / ');
}

/** Features of the free plan (same wording everywhere). */
export function freePlanFeatures(free: PublicPlans['free']) {
  return [
    `${free.sites} website${free.sites > 1 ? 's' : ''}`,
    `${gb(free.diskMb)} SSD storage`,
    `PHP 8.3 + ${free.databases} MySQL database${free.databases > 1 ? 's' : ''}`,
    'Free SSL (HTTPS)',
    'File Manager & FTP',
    'No forced ads',
  ];
}

/** Features of a paid plan (same wording everywhere). */
export function paidPlanFeatures(p: PaidPlanInfo) {
  return [
    `${p.sites} website${p.sites > 1 ? 's' : ''} per plan`,
    `${gb(p.diskMb)} SSD storage per website`,
    `${p.databases} MySQL database${p.databases > 1 ? 's' : ''} per website`,
    'Automatic daily backups (7 kept)',
    'Never paused for inactivity',
    'Free SSL (HTTPS)',
  ];
}

let cache: PublicPlans | null = null;
let inflight: Promise<PublicPlans | null> | null = null;

function fetchPlans(): Promise<PublicPlans | null> {
  if (!inflight) {
    inflight = fetch('/api/public/plans', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (!d || !d.ok || !Array.isArray(d.plans) || !d.free) return null;
        const mode = d.display?.mode === 'INR' || d.display?.mode === 'USD' ? d.display.mode : 'both';
        cache = {
          paymentsOn: Boolean(d.paymentsOn),
          display: { mode, primary: mode === 'both' ? (d.display?.primary === 'USD' ? 'USD' : 'INR') : mode },
          free: {
            sites: Number(d.free.sites) || DEFAULT_PUBLIC_PLANS.free.sites,
            diskMb: Number(d.free.diskMb) || DEFAULT_PUBLIC_PLANS.free.diskMb,
            databases: Number(d.free.databases) || DEFAULT_PUBLIC_PLANS.free.databases,
          },
          plans: (d.plans as PaidPlanInfo[]).map((p) => ({
            id: String(p.id),
            name: String(p.name),
            sites: Number(p.sites),
            diskMb: Number(p.diskMb),
            databases: Number(p.databases),
            prices: {
              INR: { 1: Number(p.prices?.INR?.[1] || 0), 12: Number(p.prices?.INR?.[12] || 0) },
              USD: { 1: Number(p.prices?.USD?.[1] || 0), 12: Number(p.prices?.USD?.[12] || 0) },
            },
          })),
          loaded: true,
        };
        return cache;
      })
      .catch(() => null)
      .finally(() => {
        setTimeout(() => {
          inflight = null;
        }, 30000);
      });
  }
  return inflight;
}

/** Plans as set in the admin console (defaults until loaded). */
export function usePublicPlans(): PublicPlans {
  const [plans, setPlans] = useState<PublicPlans>(cache || DEFAULT_PUBLIC_PLANS);
  useEffect(() => {
    let active = true;
    void fetchPlans().then((p) => {
      if (active && p) setPlans(p);
    });
    return () => {
      active = false;
    };
  }, []);
  return plans;
}
