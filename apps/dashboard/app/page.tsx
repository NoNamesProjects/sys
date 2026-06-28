import Link from 'next/link';
import { requireOperator } from '../lib/auth';
import { orchestrator } from '../lib/orchestrator';
import { Sidebar } from '../components/Sidebar';
import { EnvBar, SummaryChips } from '../components/ui';
import { OrderWorkboard } from '../components/OrderWorkboard';
import { OrderFilters } from '../components/OrderFilters';
import { AutoRefresh } from '../components/AutoRefresh';
import type { HealthEnv, OrderProjection } from '../lib/types';

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; from?: string; to?: string }> }) {
  await requireOperator();
  const sp = await searchParams;
  const hasFilters = Boolean(sp.q || sp.status || sp.from || sp.to);

  let health: HealthEnv | null = null;
  let orders: OrderProjection[] = [];
  let serverTotal = 0;
  let error: string | null = null;
  try {
    const [h, list] = await Promise.all([
      orchestrator.health(),
      orchestrator.listOrders({ q: sp.q, status: sp.status, from: sp.from, to: sp.to, limit: 100 }),
    ]);
    health = h;
    orders = list.orders;
    serverTotal = list.total;
  } catch (e) {
    error = (e as Error).message;
  }

  const reviewCount = orders.filter((o) => ['NEEDS_REVIEW', 'ERROR_EMAIL', 'FAILED'].includes(o.status)).length;
  const done = orders.filter((o) => o.status === 'DONE').length;
  const total = orders.length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const showWorkspace = total > 0 || hasFilters;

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
                  <div className="psub">{hasFilters ? `${serverTotal} αποτελέσματα` : `${serverTotal} παραγγελίες · ${done} ολοκληρωμένες`}</div>
                </div>
                <div className="pheadactions">
                  <AutoRefresh intervalMs={9000} />
                  <Link className="btn prim" href="/upload">
                    Νέα παρτίδα →
                  </Link>
                </div>
              </div>

              {showWorkspace ? (
                <>
                  {total > 0 ? (
                    <>
                      <div className="pbar">
                        <div className="pfill" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="pbarmeta">
                        <span>
                          <span className="mono">{done}</span> από <span className="mono">{total}</span> {hasFilters ? 'στα φιλτραρισμένα' : 'παραγγελίες'} ολοκληρώθηκαν
                        </span>
                        <span>Οι αποτυχίες δεν σταματούν την παρτίδα</span>
                      </div>
                      <SummaryChips orders={orders} />
                    </>
                  ) : null}

                  <OrderFilters basePath="/" showDate total={serverTotal} />

                  {total > 0 ? (
                    <>
                      <OrderWorkboard orders={orders} linkBase="/history" variant="table" />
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
                      <div className="echeck">∅</div>
                      <div className="etitle">Καμία παραγγελία με αυτά τα φίλτρα</div>
                      <div className="esub">Δοκίμασε διαφορετική αναζήτηση, κατάσταση ή ημερομηνία — ή καθάρισε τα φίλτρα.</div>
                    </div>
                  )}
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
