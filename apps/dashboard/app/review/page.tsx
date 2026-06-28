import Link from 'next/link';
import { requireOperator } from '../../lib/auth';
import { orchestrator } from '../../lib/orchestrator';
import { Sidebar } from '../../components/Sidebar';
import { EnvBar } from '../../components/ui';
import { OrderWorkboard } from '../../components/OrderWorkboard';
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
            <OrderWorkboard orders={review} linkBase="/history" variant="review" />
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
