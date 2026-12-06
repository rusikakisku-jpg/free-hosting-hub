'use client';

import React, { useEffect, useState } from 'react';
import NotFound from '@/app/not-found';
import { AdminDashboard } from './AdminDashboard';

const ADMIN_HOST = 'setup.freehostinghub.com';

export function AdminHostGuard() {
  const [status, setStatus] = useState<'checking' | 'allowed' | 'blocked'>('checking');

  useEffect(() => {
    try {
      const host = window.location.hostname.toLowerCase();
      const pathname = window.location.pathname;
      const isRootPath = pathname === '/' || pathname === '';
      const isAdminSectionPath = /^\/(users|hosting-accounts|static-websites|servers|php-websites|payments|orders|login-history|malware-scanner|website-traffic|user-activity|backups|security-bots|domains|plans|support|blogs|settings)\/?$/.test(pathname);
      setStatus(host === ADMIN_HOST && (isRootPath || isAdminSectionPath) ? 'allowed' : 'blocked');
    } catch {
      setStatus('blocked');
    }
  }, []);

  if (status === 'checking') {
    return (
      <div className="min-h-[65vh] flex items-center justify-center">
        <span className="text-xs font-semibold text-slate-400">Verifying host...</span>
      </div>
    );
  }

  if (status === 'blocked') {
    return <NotFound />;
  }

  return <AdminDashboard />;
}
