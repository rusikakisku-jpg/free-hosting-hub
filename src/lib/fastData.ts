'use client';

import { useEffect, useState } from 'react';

/**
 * Small speed helpers for the client dashboard.
 *
 * getJsonFast(url, { share }): GET JSON with
 *  - instant answers: the last answer for the same URL is returned right away (`cached`), the fresh one follows
 *    (`fresh`), so moving between dashboard sections shows data immediately and updates it quietly;
 *  - one request at a time: with share=true (first load of a panel, prefetch) a request for the same URL that is
 *    already running is reused. Reloads after a change use share=false, so they always fetch fresh data.
 * The memory cache is per signed-in user (keyed by the saved session email) and lives only in this browser tab.
 * Only plain GET lists are cached here (no passwords: login details are always POST requests).
 *
 * useSlowFlag(loading): true only after `loading` has lasted a moment, so spinners appear only on slow networks.
 */

const SESSION_KEY = 'fhh_auth_session';
const SHARE_MS = 2000;
const cache = new Map<string, unknown>();
const inflight = new Map<string, { at: number; promise: Promise<unknown> }>();

function userScope(): string {
  try {
    const saved = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
    const email = saved ? String((JSON.parse(saved) as { email?: string }).email || '') : '';
    return email.toLowerCase();
  } catch {
    return '';
  }
}

export function getJsonFast<T>(url: string, { share = false }: { share?: boolean } = {}): { cached: T | undefined; fresh: Promise<T> } {
  const key = `${userScope()}|${url}`;
  const now = Date.now();
  const running = inflight.get(key);
  let promise: Promise<unknown>;
  if (share && running && now - running.at < SHARE_MS) {
    promise = running.promise;
  } else {
    promise = fetch(url, { credentials: 'include', cache: 'no-store' })
      .then((res) => res.json())
      .then((data: unknown) => {
        const ok = data && typeof data === 'object' && (data as { ok?: boolean }).ok !== false;
        if (ok) cache.set(key, data);
        else cache.delete(key);
        return data;
      })
      .finally(() => {
        setTimeout(() => {
          if (inflight.get(key)?.promise === promise) inflight.delete(key);
        }, SHARE_MS);
      });
    inflight.set(key, { at: now, promise });
  }
  return { cached: cache.get(key) as T | undefined, fresh: promise as Promise<T> };
}

/** Starts loading these URLs in the background so the sections open with data ready. */
export function prefetchJson(urls: string[]): void {
  for (const url of urls) void getJsonFast(url, { share: true }).fresh.catch(() => null);
}

/** Forget all cached answers (on sign out). */
export function clearFastData(): void {
  cache.clear();
  inflight.clear();
}

export function useSlowFlag(loading: boolean, delayMs = 400): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) {
      setSlow(false);
      return undefined;
    }
    const timer = setTimeout(() => setSlow(true), delayMs);
    return () => clearTimeout(timer);
  }, [loading, delayMs]);
  return slow;
}
