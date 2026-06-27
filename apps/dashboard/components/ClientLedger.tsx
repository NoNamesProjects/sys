import type { OrderDetailProjection, PipelineStep } from '@/lib/types';

/**
 * THE signature element — the 4-step pipeline rendered as a calm vertical timeline.
 * State encoding per node:
 *   done    → solid green node with ✓, green spine below
 *   failed  → solid terra node with !, shows review.reason + review.calm (terra)
 *   active  → hollow indigo node, pulsing (reuses @keyframes pulse), neutral spine
 *   pending → hollow grey node, neutral spine
 * Pure presentational (no client state) so it can render inside the server dossier.
 */

const ShieldIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3 4 6v5c0 5 3.4 7.7 8 9 4.6-1.3 8-4 8-9V6z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);

function placeholder(state: PipelineStep['state']): string {
  if (state === 'active') return 'Σε εξέλιξη…';
  if (state === 'pending') return 'Σε αναμονή';
  return '—';
}

/** Screen-reader-only state word — done/failed are otherwise signalled only by colour (WCAG 1.4.1). */
const SR_STATE: Partial<Record<PipelineStep['state'], string>> = {
  done: 'Ολοκληρώθηκε',
  failed: 'Απέτυχε',
};

function stepValue(i: number, state: PipelineStep['state'], d: OrderDetailProjection): string {
  switch (i) {
    case 0:
      return d.voucher ?? placeholder(state); // Ετικέτα → voucher
    case 1:
      return d.mark ?? placeholder(state); // Απόδειξη → ΜΑΡΚ
    case 2:
      return state === 'done' ? 'Στάλθηκε στον πελάτη' : placeholder(state); // Email
    default:
      return d.statusLabel; // Έτοιμο → overall status
  }
}

export function ClientLedger({ detail }: { detail: OrderDetailProjection }) {
  const steps = detail.pipeline;
  return (
    <ol className="ledger">
      {steps.map((s, i) => {
        const mark = s.state === 'done' ? '✓' : s.state === 'failed' ? '!' : '';
        const showReview = s.state === 'failed' && !!detail.review && detail.review.step === s.label;
        const valueMono = i < 2; // voucher + ΜΑΡΚ are codes
        return (
          <li key={s.label} className={`lstep ${s.state}`}>
            <span className="lnode" aria-hidden="true">
              {mark}
            </span>
            {i < steps.length - 1 ? <span className={`lspine${s.state === 'done' ? ' fill' : ''}`} aria-hidden="true" /> : null}
            <div className="lbody">
              <span className="lname">
                {s.label}
                {SR_STATE[s.state] ? <span className="sr-only"> — {SR_STATE[s.state]}</span> : null}
              </span>
              {showReview && detail.review ? (
                <>
                  <span className="lval terra">{detail.review.reason}</span>
                  <span className="lcalm">
                    {ShieldIcon}
                    {detail.review.calm}
                  </span>
                </>
              ) : (
                <span className={`lval${valueMono ? ' mono' : ''}`}>{stepValue(i, s.state, detail)}</span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
