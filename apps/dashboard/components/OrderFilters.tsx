'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { DateRangePicker } from './DateRangePicker';

const STATUS_OPTIONS: Array<[string, string]> = [
  ['', 'Όλες οι καταστάσεις'],
  ['DONE', 'Ολοκληρώθηκαν'],
  ['IN_PROGRESS', 'Σε εξέλιξη'],
  ['NEEDS_REVIEW', 'Χρειάζονται έλεγχο'],
  ['ERROR_EMAIL', 'Σφάλμα email'],
  ['FAILED', 'Απέτυχαν'],
  ['PENDING', 'Σε αναμονή'],
];

const NEEDS_ATTENTION = 'NEEDS_REVIEW,ERROR_EMAIL,FAILED';

function isoDay(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - offsetDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Αποστολή order filter card — unified search (order # / voucher / ΜΑΡΚ) + a status dropdown +
 * an Από–Έως date range, with one-tap quick-filter pills, a result count and a clear control.
 * URL-driven; reused on the Πίνακας (showDate) and History.
 */
export function OrderFilters({
  basePath,
  showDate = false,
  total,
}: {
  basePath: string;
  showDate?: boolean;
  total?: number;
}) {
  const router = useRouter();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get('q') ?? '');

  function push(next: Record<string, string | undefined>) {
    const params = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v) params.set(k, v);
      else params.delete(k);
    }
    params.delete('page');
    const s = params.toString();
    router.push(s ? `${basePath}?${s}` : basePath);
  }

  const today = isoDay(0);
  const status = sp.get('status') ?? '';
  const from = sp.get('from') ?? '';
  const to = sp.get('to') ?? '';
  const selectValue = STATUS_OPTIONS.some(([v]) => v === status) ? status : '';
  const hasFilters = Boolean(q || status || from || to);

  const quicks = [
    {
      key: 'today',
      label: 'Σήμερα',
      dot: 'indigo',
      on: from === today && to === today,
      set: { from: today, to: today },
    },
    {
      key: 'week',
      label: '7 ημέρες',
      dot: 'indigo',
      on: from === isoDay(6) && to === today,
      set: { from: isoDay(6), to: today },
    },
    {
      key: 'review',
      label: 'Χρειάζονται έλεγχο',
      dot: 'terra',
      on: status === NEEDS_ATTENTION,
      set: { status: NEEDS_ATTENTION },
    },
    { key: 'done', label: 'Έτοιμα', dot: 'green', on: status === 'DONE', set: { status: 'DONE' } },
  ] as const;

  function toggleQuick(qk: (typeof quicks)[number]) {
    if (qk.on) push(Object.fromEntries(Object.keys(qk.set).map((k) => [k, undefined])));
    else push(qk.set);
  }

  return (
    <div className="filterbar">
      <div className="filterrow">
        <div className="fsearch">
          <svg viewBox="0 0 24 24">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.3-4.3" />
          </svg>
          <input
            placeholder="Αναζήτηση #, voucher ή ΜΑΡΚ…"
            value={q}
            aria-label="Αναζήτηση παραγγελίας"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') push({ q: q || undefined });
            }}
          />
        </div>
        <select
          className="fselect"
          value={selectValue}
          aria-label="Κατάσταση"
          onChange={(e) => push({ status: e.target.value || undefined })}
        >
          {STATUS_OPTIONS.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        {showDate ? (
          <div className="fdates">
            <span>Περίοδος</span>
            <DateRangePicker
              value={{ from: from || undefined, to: to || undefined }}
              label="Περίοδος"
              placeholder="Επιλογή περιόδου"
              onChange={(r) => push({ from: r.from, to: r.to })}
            />
          </div>
        ) : null}
      </div>

      <div className="fdivider" />

      <div className="qrow">
        {quicks.map((qk) => (
          <button
            key={qk.key}
            className={`qpill ${qk.dot}${qk.on ? ' on' : ''}`}
            aria-pressed={qk.on}
            onClick={() => toggleQuick(qk)}
          >
            <span className="qd" />
            {qk.label}
          </button>
        ))}
        <div className="fmeta">
          {typeof total === 'number' ? (
            <span>
              <span className="fcount">{total}</span> {total === 1 ? 'αποτέλεσμα' : 'αποτελέσματα'}
            </span>
          ) : null}
          {hasFilters ? (
            <button
              className="fclear"
              onClick={() => router.push(basePath)}
              aria-label="Καθαρισμός φίλτρων"
            >
              ✕ Καθαρισμός
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
