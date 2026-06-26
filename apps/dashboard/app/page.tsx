import Link from 'next/link';
import { requireOperator } from '../lib/auth';
import { orchestrator } from '../lib/orchestrator';
import { Sidebar } from '../components/Sidebar';
import { EnvBar, SummaryChips, OrderTable } from '../components/ui';
import type { HealthEnv, OrderProjection } from '../lib/types';

export default async function DashboardPage() {
  await requireOperator();

  let health: HealthEnv | null = null;
  let orders: OrderProjection[] = [];
  let error: string | null = null;
  try {
    [health, { orders }] = await Promise.all([orchestrator.health(), orchestrator.listOrders()]);
  } catch (e) {
    error = (e as Error).message;
  }

  const reviewCount = orders.filter((o) => ['NEEDS_REVIEW', 'ERROR_EMAIL', 'FAILED'].includes(o.status)).length;
  const done = orders.filter((o) => o.status === 'DONE').length;
  const total = orders.length;
  const pct = total ? Math.round((done / total) * 100) : 0;

  return (
    <div className="app">
      <Sidebar active="panel" reviewCount={reviewCount} mode={health?.env ?? 'sandbox'} />
      <div className="main">
        {health ? <EnvBar health={health} /> : null}
        <div className="content">
          {error ? (
            <div className="empty">
              <div className="echeck" style={{ background: 'var(--terra-bg)', color: 'var(--terra)' }}>
                !
              </div>
              <div className="etitle">Ο orchestrator δεν είναι διαθέσιμος</div>
              <div className="esub">Ξεκίνησε την υπηρεσία (`pnpm --filter @rigo/orchestrator start`) και ανανέωσε. Λεπτομέρεια: {error}</div>
            </div>
          ) : (
            <>
              <div className="phead">
                <div>
                  <div className="peyebrow">Επεξεργασία παραγγελιών</div>
                  <h1 className="ptitle">Πίνακας</h1>
                  <div className="psub">
                    {total} παραγγελίες · {done} ολοκληρωμένες
                  </div>
                </div>
                <Link className="btn prim" href="/upload">
                  Νέα παρτίδα →
                </Link>
              </div>

              {total > 0 ? (
                <>
                  <div className="pbar">
                    <div className="pfill" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="pbarmeta">
                    <span>
                      <span className="mono">{done}</span> από <span className="mono">{total}</span> παραγγελίες ολοκληρώθηκαν
                    </span>
                    <span>Οι αποτυχίες δεν σταματούν την παρτίδα</span>
                  </div>
                  <SummaryChips orders={orders} />
                  <OrderTable orders={orders} />
                  {reviewCount > 0 ? (
                    <div className="donebar" style={{ background: 'var(--terra-bg)', borderColor: '#e7cfba' }}>
                      <div className="bigicon" style={{ background: 'var(--terra)' }}>
                        !
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 600, fontSize: 15 }}>
                          <span className="mono">{reviewCount}</span> παραγγελίες χρειάζονται έλεγχο
                        </div>
                        <div style={{ fontSize: 13, color: 'var(--mut)', marginTop: 3 }}>Καμία διπλή χρέωση ή διπλό παραστατικό — η επανάληψη είναι ασφαλής.</div>
                      </div>
                      <Link className="btn" href="/review">
                        Δες τι χρειάζεται έλεγχο
                      </Link>
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="empty">
                  <div className="echeck">↑</div>
                  <div className="etitle">Καμία παραγγελία ακόμη</div>
                  <div className="esub">Ανέβασε ένα CSV παραγγελιών για να ξεκινήσει η έκδοση αποδείξεων και ετικετών BOX NOW.</div>
                  <Link className="btn prim" href="/upload" style={{ marginTop: 22 }}>
                    Νέα παρτίδα
                  </Link>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
