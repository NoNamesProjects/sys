import Link from 'next/link';
import { requireOperator } from '@/lib/auth';
import { orchestrator } from '@/lib/orchestrator';
import { Sidebar } from '@/components/Sidebar';
import { EnvBar, OrderTable } from '@/components/ui';
import { OrderFilters } from '@/components/OrderFilters';
import type { HealthEnv, OrderProjection } from '@/lib/types';

const PAGE_SIZE = 20;

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; from?: string; to?: string; page?: string }>;
}) {
  await requireOperator();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? '1') || 1);

  let health: HealthEnv | null = null;
  let orders: OrderProjection[] = [];
  let total = 0;
  let error: string | null = null;
  try {
    health = await orchestrator.health();
    const res = await orchestrator.listOrders({
      q: sp.q,
      status: sp.status,
      from: sp.from,
      to: sp.to,
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    });
    orders = res.orders;
    total = res.total;
  } catch (e) {
    error = (e as Error).message;
  }
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const qs = (p: number) => {
    const u = new URLSearchParams();
    if (sp.q) u.set('q', sp.q);
    if (sp.status) u.set('status', sp.status);
    if (sp.from) u.set('from', sp.from);
    if (sp.to) u.set('to', sp.to);
    u.set('page', String(p));
    return u.toString();
  };

  return (
    <div className="app">
      <Sidebar active="history" reviewCount={0} mode={health?.env ?? 'sandbox'} />
      <div className="main">
        {health ? <EnvBar health={health} /> : null}
        <div className="content">
          <div className="phead">
            <div>
              <div className="peyebrow">Αρχείο</div>
              <h1 className="ptitle">Ιστορικό</h1>
              <div className="psub">{total} παραγγελίες</div>
            </div>
          </div>
          <OrderFilters basePath="/history" showDate total={total} />
          {error ? (
            <div className="empty">
              <div
                className="echeck"
                style={{ background: 'var(--terra-bg)', color: 'var(--terra)' }}
              >
                !
              </div>
              <div className="etitle">Ο orchestrator δεν είναι διαθέσιμος</div>
              <div className="esub">{error}</div>
            </div>
          ) : orders.length ? (
            <>
              <OrderTable orders={orders} linkBase="/history" />
              <div className="pbarmeta" style={{ marginTop: 16 }}>
                <span>
                  Σελίδα <span className="mono">{page}</span> /{' '}
                  <span className="mono">{pages}</span>
                </span>
                <span style={{ display: 'flex', gap: 10 }}>
                  {page > 1 ? (
                    <Link className="btn sm" href={`/history?${qs(page - 1)}`}>
                      ← Προηγούμενη
                    </Link>
                  ) : null}
                  {page < pages ? (
                    <Link className="btn sm" href={`/history?${qs(page + 1)}`}>
                      Επόμενη →
                    </Link>
                  ) : null}
                </span>
              </div>
            </>
          ) : (
            <div className="empty">
              <div className="echeck">∅</div>
              <div className="etitle">Καμία παραγγελία</div>
              <div className="esub">Δεν βρέθηκαν παραγγελίες με αυτά τα φίλτρα.</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
