import { requireOperator } from '@/lib/auth';
import { orchestrator } from '@/lib/orchestrator';
import { Sidebar } from '@/components/Sidebar';
import { EnvBar } from '@/components/ui';
import { StatsPeriod } from '@/components/StatsPeriod';
import { formatMoney, formatHours, formatDayLong, formatDayShort } from '@/lib/format';
import type { HealthEnv, StatsResponse } from '@/lib/types';

/** Status → Greek label + dot/bar tone. Mirrors STATUS_CHIPS (packages/core/status.ts). */
const STATUS_META: Array<{ key: string; label: string; tone: 'green' | 'indigo' | 'terra' | 'idle' }> = [
  { key: 'DONE', label: 'Ολοκληρώθηκαν', tone: 'green' },
  { key: 'IN_PROGRESS', label: 'Σε εξέλιξη', tone: 'indigo' },
  { key: 'DRY_RUN_OK', label: 'Δοκιμή OK', tone: 'indigo' },
  { key: 'NEEDS_REVIEW', label: 'Χρειάζονται έλεγχο', tone: 'terra' },
  { key: 'ERROR_EMAIL', label: 'Σφάλμα email', tone: 'terra' },
  { key: 'FAILED', label: 'Απέτυχαν', tone: 'terra' },
  { key: 'PENDING', label: 'Σε αναμονή', tone: 'idle' },
];

const VOLUME_CAP = 30; // mini chart shows at most the last 30 active days

export default async function StatsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  await requireOperator();
  const sp = await searchParams;

  let health: HealthEnv | null = null;
  let stats: StatsResponse | null = null;
  let error: string | null = null;
  try {
    health = await orchestrator.health();
  } catch {
    /* orchestrator down — still render the shell */
  }
  try {
    stats = await orchestrator.getStats({ from: sp.from, to: sp.to });
  } catch (e) {
    error = (e as Error).message;
  }

  const reviewCount = stats ? (stats.byStatus.NEEDS_REVIEW ?? 0) + (stats.byStatus.ERROR_EMAIL ?? 0) + (stats.byStatus.FAILED ?? 0) : 0;
  const pct = stats ? Math.round(stats.successRate * 100) : 0;

  // by-status rows (only non-zero), with proportion of the total
  const statusRows = stats
    ? STATUS_META.map((m) => ({ ...m, count: stats!.byStatus[m.key] ?? 0 })).filter((r) => r.count > 0)
    : [];
  const statusMax = statusRows.reduce((mx, r) => Math.max(mx, r.count), 0) || 1;

  // volume bars (cap to the last N active days)
  const volume = stats ? stats.volumeByDay.slice(-VOLUME_CAP) : [];
  const volMax = volume.reduce((mx, d) => Math.max(mx, d.count), 0) || 1;

  // top failures, proportion of the worst code
  const failures = stats?.topFailures ?? [];
  const failMax = failures.reduce((mx, f) => Math.max(mx, f.count), 0) || 1;

  const hasData = Boolean(stats && stats.total > 0);

  return (
    <div className="app">
      <Sidebar active="stats" reviewCount={reviewCount} mode={health?.env ?? 'sandbox'} />
      <div className="main">
        {health ? <EnvBar health={health} /> : null}
        <div className="content">
          <div className="phead">
            <div>
              <div className="peyebrow">Επισκόπηση</div>
              <h1 className="ptitle">Στατιστικά</h1>
              <div className="psub">
                {stats ? `${stats.total} παραγγελίες${sp.from || sp.to ? ' στην επιλεγμένη περίοδο' : ' συνολικά'}` : 'Σύνοψη επεξεργασίας παραγγελιών'}
              </div>
            </div>
          </div>

          <StatsPeriod />

          {error ? (
            <div className="empty">
              <div className="echeck" style={{ background: 'var(--terra-bg)', color: 'var(--terra-ink)' }}>
                !
              </div>
              <div className="etitle">Ο orchestrator δεν είναι διαθέσιμος</div>
              <div className="esub">{error}</div>
            </div>
          ) : !hasData ? (
            <div className="empty">
              <div className="echeck">∅</div>
              <div className="etitle">Καμία παραγγελία ακόμη</div>
              <div className="esub">Μόλις επεξεργαστείς την πρώτη παρτίδα, εδώ θα δεις όγκο, ποσοστό επιτυχίας και ποσά παραστατικών.</div>
            </div>
          ) : (
            <>
              {/* ── KPI row (reuses the .chips vocabulary from the Πίνακας) ─────────── */}
              <div className="chips">
                <div className="chip">
                  <span className="chipdot cd-idle" aria-hidden="true" />
                  <div>
                    <div className="num mono">{stats!.total}</div>
                    <div className="lab">Σύνολο παραγγελιών</div>
                  </div>
                </div>
                <div className="chip">
                  <span className="chipdot cd-green" aria-hidden="true" />
                  <div>
                    <div className="num mono">{pct}%</div>
                    <div className="lab">Ολοκληρωμένες (επιτυχία)</div>
                  </div>
                </div>
                <div className="chip money">
                  <span className="chipdot cd-green" aria-hidden="true" />
                  <div>
                    <div className="num mono">{formatMoney(stats!.issued.gross)}</div>
                    <div className="lab">
                      Εκδόθηκαν · ΦΠΑ <span className="mono">{formatMoney(stats!.issued.vat)}</span>
                    </div>
                  </div>
                </div>
                <div className="chip">
                  <span className="chipdot cd-indigo" aria-hidden="true" />
                  <div>
                    <div className="num mono">{formatHours(stats!.avgHoursToDone)}</div>
                    <div className="lab">Μ.ό. ώρες ως ολοκλήρωση</div>
                  </div>
                </div>
              </div>

              {/* ── analytics grid (reuses .dgrid: chart left, breakdowns right) ───── */}
              <div className="dgrid">
                {/* MAIN — volume by day */}
                <div>
                  <section className="card">
                    <header className="cdcard">
                      <h2>Όγκος ανά ημέρα</h2>
                      <span className="cdmeta mono">{volume.length} {volume.length === 1 ? 'ημέρα' : 'ημέρες'}</span>
                    </header>
                    <figure className="barchart" role="group" aria-label="Όγκος παραγγελιών ανά ημέρα">
                      <div className="bars">
                        {volume.map((d, i) => {
                          const h = d.count > 0 ? Math.max(3, Math.round((d.count / volMax) * 100)) : 0;
                          const long = formatDayLong(d.day);
                          return (
                            <div className="barcol" key={d.day} title={`${long}: ${d.count} ${d.count === 1 ? 'παραγγελία' : 'παραγγελίες'}`}>
                              <span className="barval mono" aria-hidden="true">
                                {d.count || ''}
                              </span>
                              <div className="bartrack">
                                <div className="barfill" style={{ height: `${h}%`, animationDelay: `${Math.min(i * 18, 360)}ms` }} />
                              </div>
                              <span className="barday mono" aria-hidden="true">
                                {formatDayShort(d.day)}
                              </span>
                              <span className="sr-only">
                                {long}: {d.count} παραγγελίες
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </figure>
                  </section>
                </div>

                {/* SIDE — status breakdown + top failures */}
                <div>
                  <section className="card">
                    <header className="cdcard">
                      <h2>Ανά κατάσταση</h2>
                    </header>
                    {statusRows.length ? (
                      <ul className="statusbreak">
                        {statusRows.map((r) => (
                          <li className="sbrow" key={r.key}>
                            <span className={`chipdot cd-${r.tone}`} aria-hidden="true" />
                            <span className="sblabel">{r.label}</span>
                            <span className="sbcount mono">{r.count}</span>
                            <span className="sbbar" aria-hidden="true">
                              <span className={`sbfill is-${r.tone}`} style={{ width: `${Math.round((r.count / statusMax) * 100)}%` }} />
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="dnote">Καμία κατάσταση να εμφανιστεί.</p>
                    )}
                  </section>

                  <section className="card">
                    <header className="cdcard">
                      <h2>Συχνότερες αιτίες αποτυχίας</h2>
                    </header>
                    {failures.length ? (
                      <ul className="faillist">
                        {failures.map((f) => (
                          <li className="sbrow" key={f.code}>
                            <span className="chipdot cd-terra" aria-hidden="true" />
                            <span className="sblabel mono failcode">{f.code}</span>
                            <span className="sbcount mono">{f.count}</span>
                            <span className="sbbar" aria-hidden="true">
                              <span className="sbfill is-terra" style={{ width: `${Math.round((f.count / failMax) * 100)}%` }} />
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="dnote">Καμία αποτυχία στο διάστημα — όλες οι παραγγελίες πέρασαν καθαρά.</p>
                    )}
                  </section>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
