'use client';
import { useState } from 'react';

const CopyIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15V5a2 2 0 0 1 2-2h8" />
  </svg>
);

const CheckIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M20 6 9 17l-5-5" />
  </svg>
);

/**
 * A value with a one-tap copy button (History dossier). Shows a ✓ tick for ~1s on copy and
 * announces the result via aria-label. Client-only because it touches navigator.clipboard.
 */
export function CopyField({ value, label, mono }: { value: string; label: string; mono?: boolean }) {
  const [ok, setOk] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setOk(true);
      window.setTimeout(() => setOk(false), 1000);
    } catch {
      /* clipboard unavailable (insecure context) — fail quietly */
    }
  }

  return (
    <span className="copyrow">
      <span className={`copyval${mono ? ' mono' : ''}`} title={value}>
        {value}
      </span>
      <button type="button" className={`copybtn${ok ? ' ok' : ''}`} onClick={copy} aria-label={ok ? `Αντιγράφηκε: ${label}` : `Αντιγραφή: ${label}`}>
        {ok ? CheckIcon : CopyIcon}
      </button>
    </span>
  );
}
