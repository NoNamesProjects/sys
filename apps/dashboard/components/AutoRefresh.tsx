'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Calm live auto-refresh for the operator panel. Re-pulls the server-rendered list on an interval
 * via router.refresh() so batches appear to process in place — no backend, no websocket.
 *
 * Behaviour (per the Phase D contract):
 *  - default ~9s cadence;
 *  - PAUSES when the tab is hidden (document.hidden) and refreshes once on return;
 *  - reduced-motion ⇒ auto is OFF by default (manual only) and the pulse never animates;
 *  - NEVER refreshes while something is busy — an in-flight action ([aria-busy]), an open bulk-action
 *    bar (a selection in progress), an open popover ([aria-expanded]) or a focused form field
 *    (the operator is typing/editing). It just skips that tick and tries the next — gentle, not jumpy;
 *  - a real on/off switch + a "refresh now" button + a polite aria-live status region.
 */

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/** True when refreshing now would interrupt the operator or wipe in-progress UI state. */
function isBusy(): boolean {
  if (typeof document === 'undefined') return false;
  const ae = document.activeElement as HTMLElement | null;
  if (ae) {
    const tag = ae.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae.isContentEditable) return true;
  }
  // in-flight action, the floating bulk-action bar, or an open popover (date picker / menu)
  return Boolean(document.querySelector('[aria-busy="true"], .bulkbar, [aria-expanded="true"]'));
}

function nowLabel(): string {
  try {
    return new Date().toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

export function AutoRefresh({ intervalMs = 9000, label = 'ζωντανή ανανέωση' }: { intervalMs?: number; label?: string }) {
  const router = useRouter();
  // Start OFF so server and first client render agree (no hydration flash); the mount effect turns it
  // on unless the user prefers reduced motion.
  const [on, setOn] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [lastAt, setLastAt] = useState<string>('');

  useEffect(() => {
    if (!prefersReducedMotion()) setOn(true);
  }, []);

  const doRefresh = useCallback(
    (announceText: string) => {
      router.refresh();
      setLastAt(nowLabel());
      if (announceText) setAnnounce(announceText);
    },
    [router],
  );

  // Interval tick — skips when hidden or busy, never tears down the timer for it.
  useEffect(() => {
    if (!on) return;
    const period = Math.max(3000, intervalMs);
    const id = window.setInterval(() => {
      if (document.hidden || isBusy()) return;
      doRefresh('Ο πίνακας ανανεώθηκε.');
    }, period);
    return () => window.clearInterval(id);
  }, [on, intervalMs, doRefresh]);

  // Refresh once when the operator returns to the tab (so they never stare at stale data).
  useEffect(() => {
    if (!on) return;
    function onVisible() {
      if (!document.hidden && !isBusy()) doRefresh('Ο πίνακας ανανεώθηκε.');
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [on, doRefresh]);

  function toggle() {
    setOn((prev) => {
      const next = !prev;
      setAnnounce(next ? 'Ζωντανή ανανέωση ενεργή.' : 'Ζωντανή ανανέωση ανενεργή.');
      return next;
    });
  }

  function manual() {
    doRefresh('Ο πίνακας ανανεώθηκε.');
  }

  return (
    <div className="liverefresh">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        className={`livetoggle${on ? ' on' : ''}`}
        onClick={toggle}
        title={on ? 'Απενεργοποίηση ζωντανής ανανέωσης' : 'Ενεργοποίηση ζωντανής ανανέωσης'}
      >
        <span className={`lvdot${on ? ' live' : ''}`} aria-hidden="true" />
        <span className="livelabel">{label}</span>
      </button>
      <button type="button" className="livenow" onClick={manual} aria-label="Ανανέωση τώρα" title="Ανανέωση τώρα">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20 11a8 8 0 1 0-.6 4" />
          <path d="M20 5v6h-6" />
        </svg>
      </button>
      {lastAt ? (
        <time className="livetime mono" aria-hidden="true">
          {lastAt}
        </time>
      ) : null}
      <span className="sr-only" aria-live="polite">
        {announce}
      </span>
    </div>
  );
}
