'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { DateRangePicker } from './DateRangePicker';

/**
 * «Στατιστικά» period filter — a single Από–Έως range that drives the /stats from/to query.
 * Reuses the same DateRangePicker as the order filters so the analytics page never drifts from
 * the rest of «Αποστολή». URL-driven (server component re-fetches getStats on change).
 */
export function StatsPeriod() {
  const router = useRouter();
  const sp = useSearchParams();
  const from = sp.get('from') ?? '';
  const to = sp.get('to') ?? '';

  function apply(next: { from?: string; to?: string }) {
    const params = new URLSearchParams();
    if (next.from) params.set('from', next.from);
    if (next.to) params.set('to', next.to);
    const s = params.toString();
    router.push(s ? `/stats?${s}` : '/stats');
  }

  return (
    <div className="filterbar">
      <div className="filterrow">
        <div className="fdates" style={{ marginLeft: 0 }}>
          <span>Περίοδος</span>
          <DateRangePicker
            value={{ from: from || undefined, to: to || undefined }}
            label="Περίοδος στατιστικών"
            placeholder="Όλο το διάστημα"
            onChange={(r) => apply({ from: r.from, to: r.to })}
          />
        </div>
        {from || to ? (
          <button className="fclear" onClick={() => router.push('/stats')} aria-label="Καθαρισμός περιόδου">
            ✕ Καθαρισμός
          </button>
        ) : null}
      </div>
    </div>
  );
}
