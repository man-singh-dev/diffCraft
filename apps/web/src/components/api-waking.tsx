'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';

export const RETRY_DELAY_MS = 3_000;
/** The free API instance takes about a minute to wake; past this it is really down. */
export const WAKE_LIMIT_MS = 120_000;

/** Shown while the API doesn't answer: re-renders the page on the server until it does, or until the limit. */
export function ApiWaking({ reason }: { reason?: string }) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [startedAt] = useState(() => Date.now());
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    // A refresh can take seconds (the server waits for the API): the next one is scheduled once it ends.
    if (refreshing || gaveUp) return;
    const timer = window.setTimeout(() => {
      if (Date.now() - startedAt >= WAKE_LIMIT_MS) setGaveUp(true);
      else startTransition(() => router.refresh());
    }, RETRY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [refreshing, gaveUp, startedAt, router]);

  return <ApiWakingView gaveUp={gaveUp} reason={reason} />;
}

export function ApiWakingView({ gaveUp, reason }: { gaveUp: boolean; reason?: string }) {
  if (gaveUp) {
    return (
      <div
        role="status"
        className="space-y-2 rounded-xl border border-red-800/50 bg-red-950/40 p-4"
      >
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-red-400" />
          <span className="text-sm font-medium text-red-400">Unreachable</span>
        </div>
        <p className="text-xs text-slate-400">
          The server isn&apos;t responding. Please try again later.
        </p>
        {reason && (
          <p className="text-xs text-slate-400">
            <span className="text-slate-500">Reason: </span>
            {reason}
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      role="status"
      className="space-y-2 rounded-xl border border-amber-800/50 bg-amber-950/40 p-4"
    >
      <div className="flex items-center gap-2">
        <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
        <span className="text-sm font-medium text-amber-300">Waking up the server…</span>
      </div>
      <p className="text-xs text-slate-400">
        It sleeps when nobody is using it, and can take about a minute to start. This page updates
        by itself.
      </p>
    </div>
  );
}
