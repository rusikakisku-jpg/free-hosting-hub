'use client';

import React, { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';

export function QuickScrollTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 450);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  if (!visible) return null;

  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      aria-label="Scroll back to top"
      className="fixed bottom-5 right-5 z-40 p-3 rounded-2xl bg-slate-900/90 dark:bg-indigo-600/95 text-white border border-slate-700/80 dark:border-indigo-400/50 shadow-xl backdrop-blur-md hover:-translate-y-0.5 transition-all"
    >
      <ArrowUp className="w-4 h-4" />
    </button>
  );
}
