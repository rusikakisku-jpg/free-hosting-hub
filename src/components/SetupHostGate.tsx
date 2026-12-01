'use client';

import React, { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AdminDashboard } from '@/components/admin/AdminDashboard';

const ADMIN_HOST = 'setup.freehostinghub.com';

/**
 * Client-side fallback router strictly for setup.freehostinghub.com.
 * If the Cloudflare edge worker already served /admin/index.html, skips duplicate rendering.
 */
export function SetupHostGate() {
  const pathname = usePathname();
  const [shouldRenderFallback, setShouldRenderFallback] = useState(false);

  useEffect(() => {
    try {
      const host = window.location.hostname.toLowerCase();
      const isSetupDomain = host === ADMIN_HOST;
      const isRootPath = pathname === '/' || pathname === '';
      const edgeAlreadyServedAdmin = document.title.startsWith('Admin Console');
      setShouldRenderFallback(isSetupDomain && isRootPath && !edgeAlreadyServedAdmin);
    } catch {
      setShouldRenderFallback(false);
    }
  }, [pathname]);

  if (!shouldRenderFallback) return null;

  return <AdminDashboard />;
}
