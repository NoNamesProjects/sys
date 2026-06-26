import Link from 'next/link';
import { requireOperator } from '@/lib/auth';
import { orchestrator } from '@/lib/orchestrator';
import { Sidebar } from '@/components/Sidebar';
import { EnvBar, StatusBadge, Pipeline } from '@/components/ui';
import { OrderActions } from '@/components/OrderActions';
import type { HealthEnv, OrderProjection } from '@/lib/types';

export default async function OrderDetailPage({ params }: { params: Promise<{ n: string }> }) {
  await requireOperator();
  const { n } = await params;
  let health: HealthEnv | null = null;
  let order: OrderProjection | null = null;
  try {
    health = await orchestrator.health();
    order = await orchestrator.getOrder(n);
  } catch {
    /* not found / orchestrator down */
  }

  const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
    <>
      <dt style={{ color: 'var(--mut)' }}>{k}</dt>
      <dd style={{ margin: 0 }}>{children}</dd>
    </>
  );

  return (
    <div className="app">
      <Sidebar active="history" reviewCount={0} mode={health?.env ?? 'sandbox'} />
      <div className="main">
        {health ? <EnvBar health={health} /> : null}
        <div className="content" style={{ maxWidth: 820 }}>
          <div className="phead">
            <div>
              <div className="peyebrow">Παραγγελία</div>
              <h1 className="ptitle mono">#{n}</h1>
            </div>
            <Link className="btn" href="/history">
              ← Ιστορικό
            </Link>
          </div>

          {!order ? (
            <div className="empty">
              <div className="etitle">Δεν βρέθηκε</div>
              <div className="esub">Η παραγγελία #{n} δεν υπάρχει σε αυτό το περιβάλλον.</div>
            </div>
          ) : (
            <div className="card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <StatusBadge status={order.status} label={order.statusLabel} />
                <OrderActions orderNumber={order.orderNumber} status={order.status} />
              </div>
              <Pipeline steps={order.pipeline} />
              <dl style={{ display: 'grid', gridTemplateColumns: '180px 1fr', gap: '10px 16px', fontSize: 14 }}>
                <Row k="Voucher (BOX NOW)">
                  <span className="mono">{order.voucher ?? '—'}</span>
                </Row>
                <Row k="ΜΑΡΚ (myDATA)">
                  <span className="mono">{order.mark ?? '—'}</span>
                </Row>
                <Row k="Παρακολούθηση">
                  {order.trackingUrl ? (
                    <a href={order.trackingUrl} target="_blank" rel="noreferrer">
                      {order.trackingUrl}
                    </a>
                  ) : (
                    '—'
                  )}
                </Row>
                <Row k="Επαλήθευση (iview.gr)">
                  {order.iviewUrl ? (
                    <a href={order.iviewUrl} target="_blank" rel="noreferrer">
                      {order.iviewUrl}
                    </a>
                  ) : (
                    '—'
                  )}
                </Row>
                <Row k="Ενημερώθηκε">
                  <span className="mono">{order.updatedAt}</span>
                </Row>
              </dl>
              <div style={{ display: 'flex', gap: 10 }}>
                <a className="btn sm" href={`/api/orders/${encodeURIComponent(order.orderNumber)}/receipt`} target="_blank" rel="noreferrer">
                  Απόδειξη PDF
                </a>
                <a className="btn sm" href={`/api/orders/${encodeURIComponent(order.orderNumber)}/label`} target="_blank" rel="noreferrer">
                  Ετικέτα PDF
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
