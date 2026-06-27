import Link from 'next/link';
import { requireOperator } from '@/lib/auth';
import { orchestrator } from '@/lib/orchestrator';
import { Sidebar } from '@/components/Sidebar';
import { EnvBar } from '@/components/ui';
import { ClientDossier } from '@/components/ClientDossier';
import type { HealthEnv, OrderDetailProjection } from '@/lib/types';

export default async function OrderDetailPage({ params }: { params: Promise<{ n: string }> }) {
  await requireOperator();
  const { n } = await params;

  let health: HealthEnv | null = null;
  let detail: OrderDetailProjection | null = null;
  try {
    health = await orchestrator.health();
  } catch {
    /* orchestrator down — still render the shell */
  }
  try {
    detail = await orchestrator.getOrderDetail(n);
  } catch {
    /* not found / orchestrator down → calm empty state below */
  }

  return (
    <div className="app">
      <Sidebar active="history" reviewCount={0} mode={health?.env ?? 'sandbox'} />
      <div className="main">
        {health ? <EnvBar health={health} /> : null}
        <div className="content">
          {detail ? (
            <ClientDossier detail={detail} />
          ) : (
            <>
              <div className="phead">
                <div>
                  <div className="peyebrow">Παραγγελία · Πελάτης</div>
                  <h1 className="ptitle mono">#{n}</h1>
                </div>
                <Link className="btn" href="/history">
                  ← Ιστορικό
                </Link>
              </div>
              <div className="empty">
                <div className="echeck" style={{ background: 'var(--line2)', color: 'var(--mut)' }}>
                  ?
                </div>
                <div className="etitle">Δεν βρέθηκε</div>
                <div className="esub">
                  Η παραγγελία <span className="mono">#{n}</span> δεν υπάρχει σε αυτό το περιβάλλον.
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
