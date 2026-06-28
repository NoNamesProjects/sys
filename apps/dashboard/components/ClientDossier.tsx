import Link from 'next/link';
import type { OrderDetailProjection } from '@/lib/types';
import { StatusBadge } from '@/components/ui';
import { ClientLedger } from '@/components/ClientLedger';
import { CopyField } from '@/components/CopyField';
import { OrderActions } from '@/components/OrderActions';
import { OrderEditForm } from '@/components/OrderEditForm';
import { DeliveryLine } from '@/components/DeliveryLine';
import { CreditNoteAction } from '@/components/CreditNoteAction';

const GDPR_NOTE = 'Τα στοιχεία πελάτη διαγράφηκαν βάσει πολιτικής διατήρησης (GDPR).';

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('el-GR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
}

/** Decimal string "1234.5" → Greek "1.234,50 €". Never re-parses to float (stays exact). */
function formatMoney(dec: string | null | undefined, currency = 'EUR'): string {
  if (dec == null) return '—';
  const neg = dec.trim().startsWith('-');
  const [intRaw, fracRaw = ''] = dec.replace('-', '').trim().split('.');
  const frac = (fracRaw + '00').slice(0, 2);
  const grouped = intRaw.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const sym = currency === 'EUR' ? '€' : currency;
  return `${neg ? '-' : ''}${grouped},${frac} ${sym}`;
}

/**
 * The per-client DOSSIER body — shared verbatim by /history/[n] and /ui-preview/client so the
 * preview can never drift from production. Renders inside the page shell's `.content`.
 */
export function ClientDossier({ detail }: { detail: OrderDetailProjection }) {
  const c = detail.customer;
  const t = detail.totals;
  const currency = t?.currency ?? 'EUR';

  const metaParts = [detail.paymentMethod ?? undefined, detail.isInvoice ? 'Τιμολόγιο (B2B)' : 'Λιανική'].filter(
    (x): x is string => Boolean(x),
  );
  const shippingLabel = detail.shipping?.lockerId ? `Locker ${detail.shipping.lockerId}` : 'Σπίτι / —';

  const addr = c?.address;
  const addrLine = addr
    ? [[addr.line1, addr.number].filter(Boolean).join(' '), [addr.postalCode, addr.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    : '';

  const labelPdf = `/api/orders/${encodeURIComponent(detail.orderNumber)}/label`;
  const receiptPdf = `/api/orders/${encodeURIComponent(detail.orderNumber)}/receipt`;
  const emptyDash = <span style={{ color: 'var(--mut)' }}>—</span>;

  return (
    <>
      {/* ── header ───────────────────────────────────────────── */}
      <div className="phead">
        <div style={{ minWidth: 0 }}>
          <div className="peyebrow">Παραγγελία · Πελάτης</div>
          <h1 className="ptitle">
            <span className="mono">#{detail.orderNumber}</span>
            {c ? (
              <>
                <span style={{ color: 'var(--mut2)', fontWeight: 400 }}> · </span>
                {c.name}
              </>
            ) : null}
          </h1>
          <div className="psub">
            <span className="mono">{formatDate(detail.createdAt)}</span>
            {metaParts.length ? ` · ${metaParts.join(' · ')}` : null}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
          <StatusBadge status={detail.status} label={detail.statusLabel} />
          <Link className="btn" href="/history">
            ← Ιστορικό
          </Link>
        </div>
      </div>

      {/* ── facts strip ──────────────────────────────────────── */}
      <div className="facts">
        <div className="fact">
          <span>Σύνολο</span>
          <b className="mono">{t ? formatMoney(t.gross, currency) : '—'}</b>
        </div>
        <div className="fact">
          <span>Τρόπος πληρωμής</span>
          <b>{detail.paymentMethod ?? '—'}</b>
        </div>
        <div className="fact">
          <span>Αποστολή</span>
          <b>{shippingLabel}</b>
        </div>
        <div className="fact">
          <span>Ημερομηνία</span>
          <b className="mono">{formatDate(detail.createdAt)}</b>
        </div>
      </div>

      {/* ── edit & fix-and-reprocess (prominent for orders needing attention) ─ */}
      {detail.payloadAvailable ? <OrderEditForm detail={detail} /> : null}

      {/* ── two-column dossier ───────────────────────────────── */}
      <div className="dgrid">
        {/* MAIN */}
        <div>
          {/* (1) signature: vertical step ledger */}
          <section className="card">
            <header className="cdcard">
              <h2>Ροή επεξεργασίας</h2>
            </header>
            <ClientLedger detail={detail} />
          </section>

          {/* (2) order contents */}
          <section className="card">
            <header className="cdcard">
              <h2>Περιεχόμενο παραγγελίας</h2>
            </header>
            {detail.payloadAvailable && t ? (
              <table className="litems">
                <caption className="sr-only">Ανάλυση γραμμών παραγγελίας με ποσότητες και αξίες</caption>
                <thead>
                  <tr>
                    <th scope="col">Περιγραφή</th>
                    <th scope="col">Ποσότητα</th>
                    <th scope="col">Καθαρή αξία</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.lines.map((l, i) => (
                    <tr key={`${l.sku ?? l.description}-${i}`}>
                      <td>
                        {l.description}
                        {l.sku ? <span className="lsku mono">{l.sku}</span> : null}
                      </td>
                      <td className="mono">{l.quantity}</td>
                      <td className="mono">{formatMoney(l.net, currency)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={2}>
                      Καθαρή αξία
                    </th>
                    <td className="mono">{formatMoney(t.net, currency)}</td>
                  </tr>
                  <tr>
                    <th scope="row" colSpan={2}>
                      ΦΠΑ
                    </th>
                    <td className="mono">{formatMoney(t.vat, currency)}</td>
                  </tr>
                  <tr className="grand">
                    <th scope="row" colSpan={2}>
                      Σύνολο
                    </th>
                    <td className="mono">{formatMoney(t.gross, currency)}</td>
                  </tr>
                </tfoot>
              </table>
            ) : (
              <p className="dnote">{GDPR_NOTE}</p>
            )}
          </section>
        </div>

        {/* SIDE */}
        <div>
          {/* (1) customer */}
          <section className="card">
            <header className="cdcard">
              <h2>Στοιχεία πελάτη</h2>
            </header>
            {c ? (
              <dl className="kv">
                <dt className="kvk">Όνομα</dt>
                <dd className="kvv">
                  <CopyField value={c.name} label="Όνομα πελάτη" />
                </dd>
                <dt className="kvk">Email</dt>
                <dd className="kvv">
                  <CopyField value={c.email} label="Email πελάτη" mono />
                </dd>
                <dt className="kvk">Τηλέφωνο</dt>
                <dd className="kvv">
                  <CopyField value={c.phone} label="Τηλέφωνο πελάτη" mono />
                </dd>
                {addrLine ? (
                  <>
                    <dt className="kvk">Διεύθυνση</dt>
                    <dd className="kvv">
                      <CopyField value={addrLine} label="Διεύθυνση" />
                    </dd>
                  </>
                ) : null}
                {c.vatNumber ? (
                  <>
                    <dt className="kvk">ΑΦΜ</dt>
                    <dd className="kvv">
                      <CopyField value={c.vatNumber} label="ΑΦΜ" mono />
                    </dd>
                  </>
                ) : null}
              </dl>
            ) : (
              <p className="dnote">{GDPR_NOTE}</p>
            )}
          </section>

          {/* (2) documents */}
          <section className="card">
            <header className="cdcard">
              <h2>Παραστατικά</h2>
            </header>
            {detail.delivery ? <DeliveryLine delivery={detail.delivery} /> : null}
            <dl className="kv">
              <dt className="kvk">Voucher</dt>
              <dd className="kvv">{detail.voucher ? <CopyField value={detail.voucher} label="Voucher BOX NOW" mono /> : emptyDash}</dd>
              <dt className="kvk">ΜΑΡΚ</dt>
              <dd className="kvv">{detail.mark ? <CopyField value={detail.mark} label="ΜΑΡΚ myDATA" mono /> : emptyDash}</dd>
            </dl>
            {detail.trackingUrl || detail.iviewUrl || detail.qrUrl ? (
              <div className="drow">
                {detail.trackingUrl ? (
                  <a className="linklike" href={detail.trackingUrl} target="_blank" rel="noreferrer">
                    Παρακολούθηση →
                  </a>
                ) : null}
                {detail.iviewUrl ? (
                  <a className="linklike" href={detail.iviewUrl} target="_blank" rel="noreferrer">
                    Επαλήθευση iview.gr →
                  </a>
                ) : null}
                {detail.qrUrl ? (
                  <a className="linklike" href={detail.qrUrl} target="_blank" rel="noreferrer">
                    QR απόδειξης →
                  </a>
                ) : null}
              </div>
            ) : null}
            <div className="drow" style={{ paddingTop: detail.trackingUrl || detail.iviewUrl || detail.qrUrl ? 0 : undefined }}>
              <a className="btn sm" href={labelPdf} target="_blank" rel="noreferrer">
                Ετικέτα PDF
              </a>
              <a className="btn sm" href={receiptPdf} target="_blank" rel="noreferrer">
                Απόδειξη PDF
              </a>
            </div>
            {/* Discreet pointer to the PUBLIC customer tracking page (no PII) — shareable with the buyer. */}
            <p className="trackshare">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 8v4l3 2" />
              </svg>
              <Link className="trackshare-link" href={`/track?n=${encodeURIComponent(detail.orderNumber)}`} target="_blank" rel="noreferrer">
                Σελίδα παρακολούθησης πελάτη →
              </Link>
            </p>
            {/* Operator-confirmed credit note / return — only renders for a DONE order with a receipt. */}
            <CreditNoteAction orderNumber={detail.orderNumber} status={detail.status} mark={detail.mark} creditNote={detail.creditNote} />
          </section>

          {/* (3) actions */}
          <section className="card">
            <header className="cdcard">
              <h2>Ενέργειες</h2>
            </header>
            <div className="drow">
              <OrderActions orderNumber={detail.orderNumber} status={detail.status} />
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
