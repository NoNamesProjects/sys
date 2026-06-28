'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import type { BulkActionResultRow, OrderProjection } from '../lib/types';
import { OrderTable } from './ui';
import { ReviewActions } from './ReviewActions';
import { BulkBar, type BulkAction } from './BulkBar';

const ATTENTION = new Set(['NEEDS_REVIEW', 'ERROR_EMAIL', 'FAILED']);

/** Native checkbox whose `indeterminate` flag (DOM-only) is driven by a ref. */
function MasterCheckbox({
  checked,
  indeterminate,
  onChange,
  label,
}: {
  checked: boolean;
  indeterminate: boolean;
  onChange: () => void;
  label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate && !checked;
  }, [indeterminate, checked]);
  return <input ref={ref} type="checkbox" className="ckbox" checked={checked} onChange={onChange} aria-label={label} />;
}

/**
 * Client island that adds multi-select + a floating bulk-action bar over a list of orders.
 * variant 'table'  → the Πίνακας/Ιστορικό grid (reuses OrderTable's selection column).
 * variant 'review' → the Ουρά ελέγχου cards (keeps each card's single-action affordance).
 * Selection is a Set of orderNumbers; the bar POSTs to /api/bulk-action and never lets one
 * order's failure abort the others (the orchestrator batches; we just render per-order results).
 */
export function OrderWorkboard({
  orders,
  linkBase,
  variant = 'table',
}: {
  orders: OrderProjection[];
  linkBase?: string;
  variant?: 'table' | 'review';
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<BulkAction | ''>('');
  const [results, setResults] = useState<BulkActionResultRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const attentionNumbers = useMemo(() => orders.filter((o) => ATTENTION.has(o.status)).map((o) => o.orderNumber), [orders]);

  // Drop selections that vanished after a refresh (e.g. an order left this filtered view).
  useEffect(() => {
    setSelected((prev) => {
      const live = new Set(orders.map((o) => o.orderNumber));
      let changed = false;
      const next = new Set<string>();
      for (const n of prev) {
        if (live.has(n)) next.add(n);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [orders]);

  const total = orders.length;
  const allSelected = total > 0 && selected.size === total;
  const someSelected = selected.size > 0;

  function toggle(n: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  }
  function toggleAll() {
    setSelected((prev) => (prev.size === total ? new Set() : new Set(orders.map((o) => o.orderNumber))));
  }
  function selectAttention() {
    setSelected((prev) => new Set([...prev, ...attentionNumbers]));
  }
  function clear() {
    setSelected(new Set());
  }

  async function run(action: BulkAction) {
    if (selected.size === 0) return;
    setBusy(action);
    setError(null);
    try {
      const res = await fetch('/api/bulk-action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderNumbers: [...selected], action }),
      });
      const data = (await res.json()) as { ok?: boolean; results?: BulkActionResultRow[]; error?: string };
      if (!res.ok || data.ok === false || !data.results) throw new Error(data.error ?? 'Αποτυχία μαζικής ενέργειας');
      setResults(data.results);
      setSelected(new Set());
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  const tools = (
    <div className="wbtools" role="group" aria-label="Επιλογή παραγγελιών">
      <label className="wbselall">
        <MasterCheckbox checked={allSelected} indeterminate={someSelected} onChange={toggleAll} label="Επιλογή όλων" />
        <span>{someSelected ? `${selected.size} επιλεγμένες` : 'Επιλογή όλων'}</span>
      </label>
      {attentionNumbers.length > 0 && variant === 'table' ? (
        <button type="button" className="wblink" onClick={selectAttention}>
          Όσων χρειάζονται έλεγχο
          <span className="wbnum mono">{attentionNumbers.length}</span>
        </button>
      ) : null}
      {someSelected ? (
        <button type="button" className="wblink mut" onClick={clear}>
          Καθαρισμός
        </button>
      ) : null}
    </div>
  );

  return (
    <div className="workboard">
      {tools}

      {variant === 'table' ? (
        <OrderTable orders={orders} linkBase={linkBase} selection={{ selected, onToggle: toggle }} />
      ) : (
        <div className="rlist">
          {orders.map((o) => {
            const sel = selected.has(o.orderNumber);
            return (
              <div key={o.orderNumber} className={`rcard${sel ? ' on' : ''}`}>
                <label className="selcell">
                  <input
                    type="checkbox"
                    className="ckbox"
                    checked={sel}
                    onChange={() => toggle(o.orderNumber)}
                    aria-label={`Επιλογή παραγγελίας #${o.orderNumber}`}
                  />
                </label>
                <div className="rwhy">
                  <div className="rtop">
                    {linkBase ? (
                      <Link className="oid mono" href={`${linkBase}/${encodeURIComponent(o.orderNumber)}`}>
                        #{o.orderNumber}
                      </Link>
                    ) : (
                      <span className="oid mono">#{o.orderNumber}</span>
                    )}
                    {o.voucher ? (
                      <span className="ocust mono" style={{ fontSize: 12.5 }}>
                        {o.voucher}
                      </span>
                    ) : null}
                    {o.review ? <span className="rstep">{o.review.step}</span> : null}
                  </div>
                  {o.review ? <div className="rreason">{o.review.reason}</div> : null}
                  {o.review ? (
                    <div className="rcalm">
                      <svg viewBox="0 0 24 24">
                        <path d="M20 6L9 17l-5-5" />
                      </svg>
                      {o.review.calm}
                    </div>
                  ) : null}
                </div>
                {o.review ? <ReviewActions orderNumber={o.orderNumber} review={o.review} /> : null}
              </div>
            );
          })}
        </div>
      )}

      <BulkBar
        count={selected.size}
        busy={busy}
        error={error}
        results={results}
        onAction={run}
        onClear={clear}
        onDismissResults={() => {
          setResults(null);
          setError(null);
        }}
      />
    </div>
  );
}
