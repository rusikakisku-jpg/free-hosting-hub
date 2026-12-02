'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import ClientDashboard, { ClientSession } from '@/components/client/ClientDashboard';

const SESSION_KEY = 'fhh_auth_session';

export default function DashboardPage() {
  const router = useRouter();
  const [session, setSession] = useState<ClientSession | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/auth/session', { cache: 'no-store', credentials: 'same-origin' });
        if (res.ok && active) {
          const data = (await res.json()) as {
            dbConnected?: boolean;
            authenticated?: boolean;
            user?: ClientSession;
          };
          if (data.dbConnected) {
            if (data.authenticated && data.user) {
              setSession(data.user);
              window.dispatchEvent(new Event('fhh-auth-changed'));
              setChecking(false);
              return;
            }
            setChecking(false);
            router.replace('/login/');
            return;
          }
        }
      } catch {
        // Fallback to localStorage below
      }

      if (!active) return;
      try {
        const saved = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as ClientSession;
          if (parsed && parsed.email && parsed.email.toLowerCase() !== 'demo@freehostinghub.com') {
            setSession(parsed);
            window.dispatchEvent(new Event('fhh-auth-changed'));
            setChecking(false);
            return;
          }
        }
      } catch {
        // Ignore storage errors
      }
      setChecking(false);
      router.replace('/login/');
    })();

    return () => {
      active = false;
    };
  }, [router]);

  const handleSignOut = async () => {
    setSession(null);
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {
      // Ignore network errors
    }
    try {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(new Event('fhh-auth-changed'));
    router.replace('/login/');
  };

  const handleDomainSync = (primaryDomain: string) => {
    setSession((prev) => {
      if (!prev || prev.domain === primaryDomain) return prev;
      const updated = { ...prev, domain: primaryDomain };
      try {
        if (localStorage.getItem(SESSION_KEY)) {
          localStorage.setItem(SESSION_KEY, JSON.stringify(updated));
        }
        if (sessionStorage.getItem(SESSION_KEY)) {
          sessionStorage.setItem(SESSION_KEY, JSON.stringify(updated));
        }
      } catch {
        // Ignore storage errors
      }
      return updated;
    });
  };

  const handleNameSync = (nextName: string) => {
    setSession((prev) => {
      if (!prev || prev.name === nextName) return prev;
      const updated = { ...prev, name: nextName };
      try {
        if (localStorage.getItem(SESSION_KEY)) {
          localStorage.setItem(SESSION_KEY, JSON.stringify(updated));
        }
        if (sessionStorage.getItem(SESSION_KEY)) {
          sessionStorage.setItem(SESSION_KEY, JSON.stringify(updated));
        }
      } catch {
        // Ignore storage errors
      }
      return updated;
    });
    window.dispatchEvent(new Event('fhh-auth-changed'));
  };

  if (checking || !session) {
    return (
      <div className="min-h-[calc(100vh-68px)] bg-grid-pattern flex items-center justify-center px-4">
        <div className="flex flex-col items-center gap-3 text-slate-600 dark:text-slate-300">
          <Loader2 className="w-7 h-7 animate-spin text-emerald-500" />
          <p className="text-xs font-semibold">Loading your Client Dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <ClientDashboard
      session={session}
      onSignOut={handleSignOut}
      onPrimaryDomainChange={handleDomainSync}
      onProfileNameChange={handleNameSync}
    />
  );
}
