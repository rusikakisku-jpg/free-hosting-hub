'use client';

import React, { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AdminDashboard } from '@/components/admin/AdminDashboard';

/**
 * Static fallback router for setup.freehostinghub.com when served without Cloudflare Pages Functions.
 * On setup.freehostinghub.com/, renders the Admin Console directly while keeping the main site untouched.
 */
export function SetupHostGate() {
  const pathname = usePathname();
  const [isSetupHostRoot, setIsSetupHostRoot] = useState(false);

  useEffect(() => {
    try {
      const host = window.location.hostname.toLowerCase();
      const isSetupDomain = host === 'setup.freehostinghub.com' || host.startsWith('setup.');
      const isRootPath = pathname === '/' || pathname === '';
      setIsSetupHostRoot(isSetupDomain && isRootPath);
    } catch {
      setIsSetupHostRoot(false);
    }
  }, [pathname]);

  if (!isSetupHostRoot) return null;

  return <AdminDashboard />;
}
