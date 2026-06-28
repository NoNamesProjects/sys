'use client';
import { useEffect, useRef } from 'react';
import type { BulkActionResultRow } from '../lib/types';

export type BulkAction = 'retry' | 'resend-email' | 'reprocess';

const ShieldIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3 4 6v5c0 5 3.4 7.7 8 9 4.6-1.3 8-4 8-9V6z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);

/**
 * The floating, announced action bar for multi-select. Pure presentational — all selection
 * state + the POST live in OrderWorkboard. Visible whenever ≥1 order is selected OR a result
 * summary is pending dismissal. Reuses the brand solid buttons (indigo / green / terra).
 */
export function BulkBar({
  count,
  busy,
  error,
  results,
  onAction,
  onClear,
  onDismissResults,
}: {
  count: number;
  busy: BulkAction | '';
  error: string | null;
  results: BulkActionResultRow[] | null;
  onAction: (action: BulkAction) => void;
  onClear: () => void;
  onDismissResults: () => void;
}) {
  // After a run the action row unmounts (count→0); move focus to the result summary so a
  // keyboard / screen-reader operator lands on the outcome instead of being dropped to <body>.
  const resultsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (results) resultsRef.current?.focus();
  }, [results]);

  if (count === 0 && !results && !error) return null;

  const ok = results ? results.filter((r) => r.ok).length : 0;
  const bad = results ? results.length - ok : 0;
  const failures = results ? results.filter((r) => !r.ok) : [];

  return (
    <div className="bulkbar" role="region" aria-label="Μαζικές ενέργειες">
      {results ? (
        <div className="bbresults" ref={resultsRef} tabIndex={-1}>
          <div className="bbressum">
            <span className={`bbresdot${bad ? ' bad' : ' ok'}`} aria-hidden="true" />
            <span aria-live="polite">
              <span className="mono">{ok}</span> ολοκληρώθηκαν
              {bad ? (
                <>
                  {' · '}
                  <span className="mono">{bad}</span> με σφάλμα
                </>
              ) : null}
            </span>
            <button type="button" className="bbresx" onClick={onDismissResults} aria-label="Κλείσιμο σύνοψης">
              ✕
            </button>
          </div>
          {failures.length ? (
            <ul className="bbreslist">
              {failures.map((f) => (
                <li key={f.orderNumber}>
                  <span className="mono">#{f.orderNumber}</span>
                  <span> — {f.error ?? 'σφάλμα'}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="bbrescalm">
              {ShieldIcon}
              Καμία διπλή χρέωση ή διπλό παραστατικό — τα ολοκληρωμένα βήματα παραλείφθηκαν.
            </p>
          )}
        </div>
      ) : null}

      {count > 0 ? (
        <div className="bbmain">
          <div className="bbcount" aria-live="polite">
            <span className="mono">{count}</span> {count === 1 ? 'επιλεγμένη' : 'επιλεγμένες'}
          </div>
          {error ? (
            <span className="err" role="alert">
              {error}
            </span>
          ) : null}
          <div className="bbactions">
            <button type="button" className="btn solvei sm" disabled={busy !== ''} onClick={() => onAction('retry')}>
              {busy === 'retry' ? '…' : 'Επανάληψη'}
            </button>
            <button type="button" className="btn solveg sm" disabled={busy !== ''} onClick={() => onAction('resend-email')}>
              {busy === 'resend-email' ? '…' : 'Επαναποστολή email'}
            </button>
            <button type="button" className="btn solvet sm" disabled={busy !== ''} onClick={() => onAction('reprocess')}>
              {busy === 'reprocess' ? '…' : 'Επανεπεξεργασία'}
            </button>
          </div>
          <button type="button" className="bbclear" onClick={onClear} disabled={busy !== ''} aria-label="Καθαρισμός επιλογής">
            ✕
          </button>
        </div>
      ) : null}
    </div>
  );
}
