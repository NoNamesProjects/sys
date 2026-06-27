'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';

const STATUS_OPTIONS: Array<[string, string]> = [
  ['', 'Όλες οι καταστάσεις'],
  ['DONE', 'Ολοκληρώθηκαν'],
  ['IN_PROGRESS', 'Σε εξέλιξη'],
  ['NEEDS_REVIEW', 'Χρειάζονται έλεγχο'],
  ['ERROR_EMAIL', 'Σφάλμα email'],
  ['FAILED', 'Απέτυχαν'],
  ['PENDING', 'Σε αναμονή'],
];

/** Reusable URL-driven order filter bar: search (orderNumber) + stage (status) + optional date range. */
export function OrderFilters({ basePath, showDate = false }: { basePath: string; showDate?: boolean }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get('q') ?? '');

  function apply(patch: Record<string, string>) {
    const params = new URLSearchParams(sp.toString());
    const merged: Record<string, string> = { q, ...patch };
    for (const [k, v] of Object.entries(merged)) {
      if (v) params.set(k, v);
      else params.delete(k);
    }
    params.delete('page');
    router.push(`${basePath}?${params.toString()}`);
  }

  const hasFilters = Boolean(sp.get('q') || sp.get('status') || sp.get('from') || sp.get('to'));

  return (
    <div className="toolbar" style={{ gap: 10, flexWrap: 'wrap' }}>
      <input
        className="input"
        style={{ maxWidth: 220 }}
        placeholder="Αναζήτηση αρ. παραγγελίας…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') apply({});
        }}
      />
      <select className="input" style={{ maxWidth: 200 }} defaultValue={sp.get('status') ?? ''} onChange={(e) => apply({ status: e.target.value })}>
        {STATUS_OPTIONS.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
      {showDate ? (
        <>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--mut)' }}>
            Από
            <input className="input" type="date" style={{ maxWidth: 158 }} defaultValue={sp.get('from') ?? ''} onChange={(e) => apply({ from: e.target.value })} />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--mut)' }}>
            Έως
            <input className="input" type="date" style={{ maxWidth: 158 }} defaultValue={sp.get('to') ?? ''} onChange={(e) => apply({ to: e.target.value })} />
          </label>
        </>
      ) : null}
      <button className="btn sm" onClick={() => apply({})}>
        Αναζήτηση
      </button>
      {hasFilters ? (
        <button className="btn sm" onClick={() => router.push(basePath)}>
          Καθαρισμός
        </button>
      ) : null}
    </div>
  );
}
