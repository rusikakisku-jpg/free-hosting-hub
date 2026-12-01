'use client';

import React from 'react';
import { AlertTriangle, Megaphone } from 'lucide-react';
import { useSiteStore } from '@/lib/siteStore';

export function LiveSiteBanner() {
  const { store, mounted } = useSiteStore();
  if (!mounted) return null;

  return (
    <>
      {store.settings.showAnnouncement && (
        <div className="bg-indigo-600 text-white text-xs sm:text-sm font-semibold py-2 px-4 text-center flex items-center justify-center gap-2">
          <Megaphone className="w-4 h-4 shrink-0 text-cyan-200" />
          <span>{store.settings.announcementText}</span>
        </div>
      )}
      {store.settings.maintenanceMode && (
        <div className="bg-amber-500 text-slate-950 text-xs sm:text-sm font-semibold py-2 px-4 text-center flex items-center justify-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{store.settings.maintenanceMessage}</span>
        </div>
      )}
    </>
  );
}
