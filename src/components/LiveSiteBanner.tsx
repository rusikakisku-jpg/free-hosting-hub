'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { useSiteStore } from '@/lib/siteStore';

export function LiveSiteBanner() {
  const { store, mounted } = useSiteStore();
  if (!mounted || !store.settings.maintenanceMode) return null;

  return (
    <div className="bg-amber-500 text-slate-950 text-xs sm:text-sm font-semibold py-2 px-4 text-center flex items-center justify-center gap-2">
      <AlertTriangle className="w-4 h-4 shrink-0" />
      <span>{store.settings.maintenanceMessage}</span>
    </div>
  );
}
