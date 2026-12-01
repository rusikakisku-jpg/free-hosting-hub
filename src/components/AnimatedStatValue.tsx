'use client';

import React, { useEffect, useRef, useState } from 'react';

interface AnimatedStatValueProps {
  target: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  fallbackText: string;
}

/**
 * Counts up smoothly when scrolled into view while rendering fallback text SSR-first.
 */
export function AnimatedStatValue({
  target,
  decimals = 0,
  prefix = '',
  suffix = '',
  fallbackText,
}: AnimatedStatValueProps) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [display, setDisplay] = useState(fallbackText);
  const startedRef = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined' || typeof requestAnimationFrame === 'undefined') {
      return;
    }

    let rafId = 0;
    let active = true;

    try {
      const observer = new IntersectionObserver(
        (entries) => {
          if (!entries[0]?.isIntersecting || startedRef.current) return;
          startedRef.current = true;
          observer.disconnect();

          const duration = 1100;
          const start = performance.now();

          const tick = (now: number) => {
            if (!active) return;
            const t = Math.min(1, (now - start) / duration);
            const eased = 1 - Math.pow(1 - t, 3);
            const current = target * eased;
            const formatted =
              decimals > 0
                ? current.toFixed(decimals)
                : Math.round(current).toLocaleString();
            setDisplay(`${prefix}${formatted}${suffix}`);
            if (t < 1) {
              rafId = requestAnimationFrame(tick);
            } else {
              setDisplay(fallbackText);
            }
          };

          rafId = requestAnimationFrame(tick);
        },
        { threshold: 0.2 },
      );

      observer.observe(el);
      return () => {
        active = false;
        observer.disconnect();
        if (rafId) cancelAnimationFrame(rafId);
      };
    } catch {
      return () => {
        active = false;
      };
    }
  }, [decimals, fallbackText, prefix, suffix, target]);

  return (
    <p ref={ref} className="text-2xl sm:text-3xl font-extrabold text-gradient tabular-nums">
      {display}
    </p>
  );
}
