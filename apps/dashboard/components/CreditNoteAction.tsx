'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatDateTime } from '@/lib/format';

const ShieldIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3 4 6v5c0 5 3.4 7.7 8 9 4.6-1.3 8-4 8-9V6z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);
const ReturnIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h11a5 5 0 0 1 0 10H9" />
  </svg>
);
const AlertIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3 2 20h20z" />
    <path d="M12 10v4M12 17.5v.5" />
  </svg>
);

/**
 * OPERATOR-CONFIRMED credit-note / return on a DONE order (legally sensitive — NEVER automatic).
 * Two deliberate steps: click «Έκδοση πιστωτικού» → an explicit "Σίγουρα;" confirm → POST.
 * Renders nothing unless the order is DONE with a receipt (mark). When a credit note already
 * exists it shows the calm issued state instead of the control. Mirrors the OrderActions pattern.
 */
export function CreditNoteAction({
  orderNumber,
  status,
  mark,
  creditNote,
}: {
  orderNumber: string;
  status: string;
  mark: string | null;
  creditNote: { mark: string; issuedAt: string } | null;
}) {
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const yesRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasArmed = useRef(false);

  // Move focus INTO the confirm when it arms; RETURN it to the trigger when it disarms (cancel/Esc).
  useEffect(() => {
    if (armed) yesRef.current?.focus();
    else if (wasArmed.current) triggerRef.current?.focus();
    wasArmed.current = armed;
  }, [armed]);

  // (1) already issued → calm, permanent record (green «done» vocabulary)
  if (creditNote) {
    return (
      <div className="cnbox">
        <div className="cnhead">Πιστωτικό παραστατικό</div>
        <div className="cnissued">
          <div className="cnmark mono">ΜΑΡΚ {creditNote.mark}</div>
          <p className="cncalm">
            {ShieldIcon}
            Εκδόθηκε <time dateTime={creditNote.issuedAt}>{formatDateTime(creditNote.issuedAt)}</time> — η αρχική απόδειξη ακυρώθηκε λογιστικά.
          </p>
        </div>
      </div>
    );
  }

  // (2) eligibility: a receipt must exist on a completed order
  if (status !== 'DONE' || !mark) return null;

  async function issue() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/credit-note', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderNumber }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? 'Η έκδοση πιστωτικού απέτυχε.');
      setArmed(false);
      router.refresh(); // dossier re-renders with detail.creditNote set
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cnbox">
      <div className="cnhead">Επιστροφή / Πιστωτικό</div>
      {!armed ? (
        <>
          <button
            ref={triggerRef}
            type="button"
            className="cnbtn"
            onClick={() => {
              setErr(null);
              setArmed(true);
            }}
          >
            {ReturnIcon}
            Έκδοση πιστωτικού
          </button>
          <p className="cnhint">
            Εκδίδει πιστωτικό παραστατικό που ακυρώνει λογιστικά την αρχική απόδειξη (<span className="mono">ΜΑΡΚ {mark}</span>). Μη αναστρέψιμο.
          </p>
        </>
      ) : (
        <div
          className="cnconfirm"
          role="group"
          aria-label="Επιβεβαίωση έκδοσης πιστωτικού"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !busy) setArmed(false);
          }}
        >
          <p className="cnwarn" role="alert">
            {AlertIcon}
            <span>
              Σίγουρα; Θα εκδοθεί πιστωτικό παραστατικό για την παραγγελία <span className="mono">#{orderNumber}</span>. Η ενέργεια είναι μη αναστρέψιμη.
            </span>
          </p>
          <div className="cnactions">
            <button ref={yesRef} type="button" className="btn solvet sm" disabled={busy} aria-busy={busy} onClick={issue}>
              {busy ? 'Έκδοση…' : 'Ναι, έκδοση πιστωτικού'}
            </button>
            <button type="button" className="btn sm" disabled={busy} onClick={() => setArmed(false)}>
              Άκυρο
            </button>
          </div>
        </div>
      )}
      {err ? (
        <p className="cnerr" role="alert">
          {err}
        </p>
      ) : null}
    </div>
  );
}
