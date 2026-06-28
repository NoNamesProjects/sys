import Link from 'next/link';
import { requireOperator } from '@/lib/auth';
import { orchestrator } from '@/lib/orchestrator';
import { Sidebar } from '@/components/Sidebar';
import { EnvBar } from '@/components/ui';
import { formatDateTime } from '@/lib/format';
import type { HealthEnv, AuditResponse } from '@/lib/types';

const PAGE_SIZE = 30;

/** Calm tone for an action code — colour is NEVER the only signal (the verb text always shows). */
function actionTone(action: string): 'done' | 'prog' | 'attn' | 'idle' {
  if (/credit-note|cancel|delete|purge|return|void/i.test(action)) return 'attn';
  if (/retry|reprocess|resend|process|issue|batch/i.test(action)) return 'prog';
  if (/done|complete|deliver/i.test(action)) return 'done';
  return 'idle';
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await requireOperator();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? '1') || 1);

  let health: HealthEnv | null = null;
  let data: AuditResponse | null = null;
  let error: string | null = null;
  try {
    health = await orchestrator.health();
  } catch {
    /* orchestrator down — still render the shell */
  }
  try {
    data = await orchestrator.listAudit({ limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  } catch (e) {
    error = (e as Error).message;
  }

  const entries = data?.entries ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="app">
      <Sidebar active="audit" reviewCount={0} mode={health?.env ?? 'sandbox'} />
      <div className="main">
        {health ? <EnvBar health={health} /> : null}
        <div className="content">
          <div className="phead">
            <div>
              <div className="peyebrow">Σύστημα</div>
              <h1 className="ptitle">Καταγραφές</h1>
              <div className="psub">
                {total} {total === 1 ? 'εγγραφή' : 'εγγραφές'} · ενέργειες χειριστή & συστήματος (χωρίς προσωπικά δεδομένα)
              </div>
            </div>
          </div>

          {error ? (
            <div className="empty">
              <div className="echeck" style={{ background: 'var(--terra-bg)', color: 'var(--terra-ink)' }}>
                !
              </div>
              <div className="etitle">Ο orchestrator δεν είναι διαθέσιμος</div>
              <div className="esub">{error}</div>
            </div>
          ) : entries.length ? (
            <>
              <div className="card">
                <table className="audtable">
                  <caption className="sr-only">Καταγραφές ενεργειών συστήματος, με ώρα, ενέργεια και λεπτομέρεια</caption>
                  <thead>
                    <tr>
                      <th scope="col">Ώρα</th>
                      <th scope="col">Ενέργεια</th>
                      <th scope="col">Λεπτομέρεια</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((e) => (
                      <tr key={e.id}>
                        <td className="audtime mono">
                          <time dateTime={e.at}>{formatDateTime(e.at)}</time>
                        </td>
                        <td>
                          <span className={`actbadge ${actionTone(e.action)}`}>{e.action}</span>
                        </td>
                        <td className="auddetail mono">{e.detail ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="pbarmeta" style={{ marginTop: 16 }}>
                <span>
                  Σελίδα <span className="mono">{page}</span> / <span className="mono">{pages}</span>
                </span>
                <span style={{ display: 'flex', gap: 10 }}>
                  {page > 1 ? (
                    <Link className="btn sm" href={`/audit?page=${page - 1}`}>
                      ← Προηγούμενη
                    </Link>
                  ) : null}
                  {page < pages ? (
                    <Link className="btn sm" href={`/audit?page=${page + 1}`}>
                      Επόμενη →
                    </Link>
                  ) : null}
                </span>
              </div>
            </>
          ) : (
            <div className="empty">
              <div className="echeck">∅</div>
              <div className="etitle">Καμία καταγραφή</div>
              <div className="esub">Δεν υπάρχουν ακόμη ενέργειες. Κάθε επανάληψη, επεξεργασία ή έκδοση πιστωτικού θα εμφανιστεί εδώ.</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
