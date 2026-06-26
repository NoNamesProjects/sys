'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';

const STATUS_OPTIONS: Array<[string, string]> = [
  ['', 'Όλες'],
  ['DONE', 'Ολοκληρώθηκαν'],
  ['IN_PROGRESS', 'Σε εξέλιξη'],
  ['NEEDS_REVIEW', 'Χρειάζονται έλεγχο'],
  ['ERROR_EMAIL', 'Σφάλμα email'],
  ['FAILED', 'Απέτυχαν'],
  ['PENDING', 'Σε αναμονή'],
];

export function HistoryFilters() {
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
    router.push(`/history?${params.toString()}`);
  }

  return (
    <div className="toolbar" style={{ gap: 10 }}>
      <input
        className="input"
        style={{ maxWidth: 240 }}
        placeholder="Αναζήτηση αρ. παραγγελίας…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') apply({});
        }}
      />
      <select
        className="input"
        style={{ maxWidth: 200 }}
        defaultValue={sp.get('status') ?? ''}
        onChange={(e) => apply({ status: e.target.value })}
      >
        {STATUS_OPTIONS.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
      <button className="btn sm" onClick={() => apply({})}>
        Αναζήτηση
      </button>
    </div>
  );
}
