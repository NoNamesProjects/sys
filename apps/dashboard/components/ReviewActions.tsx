'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ReviewInfo } from '../lib/types';

const btnClass: Record<string, string> = { retry: 'solvei', 'resend-email': 'solveg', 'fix-and-retry': 'solvet', none: '' };
const actionLabel: Record<string, string> = { retry: 'Επανάληψη', 'resend-email': 'Επαναποστολή email', 'fix-and-retry': 'Διόρθωση & επανάληψη', none: '—' };

export function ReviewActions({ orderNumber, review }: { orderNumber: string; review: ReviewInfo }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/order-action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderNumber, action: review.action }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? 'failed');
      router.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ractions">
      {err ? <span className="err">{err}</span> : null}
      <button className={`btn ${btnClass[review.action] ?? ''} sm`} onClick={run} disabled={busy || review.action === 'fix-and-retry'}>
        {busy ? '…' : actionLabel[review.action]}
      </button>
    </div>
  );
}
