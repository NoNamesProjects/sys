'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** Status-driven recovery actions usable on any order (History detail). Reuses /api/order-action. */
export function OrderActions({ orderNumber, status }: { orderNumber: string; status: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState<string | null>(null);

  async function run(action: 'retry' | 'resend-email' | 'reprocess') {
    setBusy(action);
    setErr(null);
    try {
      const res = await fetch('/api/order-action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderNumber, action }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? 'failed');
      router.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  const canResend = status === 'ERROR_EMAIL';
  const canRetry = !['DONE', 'PENDING', 'DRY_RUN_OK'].includes(status);

  return (
    <div className="ractions" style={{ flexWrap: 'wrap' }}>
      {err ? (
        <span className="err" role="alert">
          {err}
        </span>
      ) : null}
      {canResend ? (
        <button className="btn solveg sm" disabled={busy !== ''} onClick={() => run('resend-email')}>
          {busy === 'resend-email' ? '…' : 'Επαναποστολή email'}
        </button>
      ) : null}
      {canRetry ? (
        <button className="btn solvei sm" disabled={busy !== ''} onClick={() => run('retry')}>
          {busy === 'retry' ? '…' : 'Επανάληψη'}
        </button>
      ) : null}
      {/* Always available — re-runs the whole pipeline (idempotent server-side). */}
      <button className="btn sm" disabled={busy !== ''} onClick={() => run('reprocess')}>
        {busy === 'reprocess' ? '…' : 'Επανεπεξεργασία'}
      </button>
    </div>
  );
}
