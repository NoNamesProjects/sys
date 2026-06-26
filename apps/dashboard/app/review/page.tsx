import Link from 'next/link';
import { requireOperator } from '../../lib/auth';
import { orchestrator } from '../../lib/orchestrator';
import { Sidebar } from '../../components/Sidebar';
import { EnvBar } from '../../components/ui';
import { ReviewActions } from '../../components/ReviewActions';
import type { HealthEnv, OrderProjection } from '../../lib/types';

export default async function ReviewPage() {
  await requireOperator();
  let health: HealthEnv | null = null;
  let orders: OrderProjection[] = [];
  try {
    [health, { orders }] = await Promise.all([orchestrator.health(), orchestrator.listOrders()]);
  } catch {
    /* render empty on orchestrator error */
  }
  const review = orders.filter((o) => o.review);

  return (
    <div className="app">
      <Sidebar active="review" reviewCount={review.length} mode={health?.env ?? 'sandbox'} />
      <div className="main">
        {health ? <EnvBar health={health} /> : null}
        <div className="content">
          <div className="phead">
            <div>
              <div className="peyebrow">Παρτίδα</div>
              <h1 className="ptitle">Ουρά ελέγχου</h1>
              <div className="psub">
                {review.length ? 'Μόνο οι παραγγελίες που χρειάζονται την προσοχή σου. Κάθε μία έχει μία ενέργεια που τη λύνει.' : 'Καμία εκκρεμότητα.'}
              </div>
            </div>
            <Link className="btn" href="/">
              ← Πίσω στον πίνακα
            </Link>
          </div>

          {review.length ? (
            <div className="rlist">
              {review.map((o) => (
                <div key={o.orderNumber} className="rcard">
                  <div className="rwhy">
                    <div className="rtop">
                      <span className="oid mono">#{o.orderNumber}</span>
                      {o.voucher ? <span className="ocust mono" style={{ fontSize: 12.5 }}>{o.voucher}</span> : null}
                      <span className="rstep">{o.review!.step}</span>
                    </div>
                    <div className="rreason">{o.review!.reason}</div>
                    <div className="rcalm">
                      <svg viewBox="0 0 24 24">
                        <path d="M20 6L9 17l-5-5" />
                      </svg>
                      {o.review!.calm}
                    </div>
                  </div>
                  <ReviewActions orderNumber={o.orderNumber} review={o.review!} />
                </div>
              ))}
            </div>
          ) : (
            <div className="empty">
              <div className="echeck">✓</div>
              <div className="etitle">Όλα τακτοποιημένα</div>
              <div className="esub">Δεν υπάρχουν παραγγελίες που χρειάζονται έλεγχο. Όλα τα παραστατικά εκδόθηκαν και τα email στάλθηκαν.</div>
              <Link className="btn prim" href="/" style={{ marginTop: 22 }}>
                Δες τον πίνακα
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
