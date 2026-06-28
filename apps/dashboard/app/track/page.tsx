import { orchestrator } from '@/lib/orchestrator';
import { BRAND } from '@/lib/brand';
import { Pipeline } from '@/components/ui';
import type { TrackResponse } from '@/lib/types';

/**
 * PUBLIC customer tracking page — no login, no Sidebar, ZERO PII. It is the customer-facing surface
 * of the «Αποστολή» system: a shareable, linkable lookup (/track?n=1234) that renders the order's
 * status, the 4-step pipeline and — when present — the BOX NOW parcel state + the customer's own
 * tracking link. Everything is server-rendered from a real <form method="get"> so it works with no
 * JavaScript and stays fully keyboard/screen-reader accessible.
 *
 * The orchestrator's X-Rigo-Secret is added server-side by orchestrator.track() and never reaches the
 * browser; the /track route is on the orchestrator's onRequest allowlist so the secret is simply
 * ignored for this public path.
 */

// No PII here, but the lookup is request-specific (and rate-limited upstream) — keep it dynamic.
export const dynamic = 'force-dynamic';

export const metadata = {
  title: `Παρακολούθηση παραγγελίας — ${BRAND.name}`,
  description: 'Επίσημη σελίδα παρακολούθησης παραγγελίας. Δεν εμφανίζονται προσωπικά στοιχεία.',
};

type LookupState = { kind: 'idle' } | { kind: 'ok'; data: TrackResponse } | { kind: 'not-found' } | { kind: 'rate-limited' } | { kind: 'error' };

/** Classify a thrown orchestrator error from its message (call<T> embeds the upstream status + body). */
function classify(e: unknown): 'not-found' | 'rate-limited' | 'error' {
  const msg = e instanceof Error ? e.message : String(e);
  if (/→\s*404/.test(msg) || /RIGO_NOT_FOUND/.test(msg)) return 'not-found';
  if (/→\s*429/.test(msg) || /RIGO_RATE_LIMITED/.test(msg)) return 'rate-limited';
  return 'error';
}

/** status → calm accent class on the public card. Mirrors the operator badge meanings. */
const STATUS_ACCENT: Record<string, string> = {
  DONE: 'is-done',
  IN_PROGRESS: 'is-prog',
  DRY_RUN_OK: 'is-prog',
  NEEDS_REVIEW: 'is-wait',
  ERROR_EMAIL: 'is-wait',
  FAILED: 'is-wait',
  PENDING: 'is-idle',
};

/** delivery state → accent class (same vocabulary as the operator dossier .pclbadge). */
const DELIVERY_ACCENT: Record<string, string> = {
  DELIVERED: 'is-delivered',
  IN_TRANSIT: 'is-transit',
  IN_LOCKER: 'is-locker',
  PENDING_PICKUP: 'is-pickup',
  RETURNED: 'is-returned',
  CANCELLED: 'is-cancelled',
};

function formatStamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString('el-GR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

export default async function TrackPage({ searchParams }: { searchParams: Promise<{ n?: string }> }) {
  const sp = await searchParams;
  const raw = (sp.n ?? '').trim();
  const queried = raw.length > 0;

  let state: LookupState = { kind: 'idle' };
  if (queried) {
    try {
      const data = await orchestrator.track(raw);
      state = { kind: 'ok', data };
    } catch (e) {
      state = { kind: classify(e) };
    }
  }

  return (
    <main className="trackpage">
      <div className="trackcard">
        <header className="trackhead">
          <div className="brand">
            <div className="logo" aria-hidden="true">
              {BRAND.mark}
            </div>
            <div className="bname">{BRAND.name}</div>
          </div>
          <p className="trackeyebrow">Αποστολή · Παρακολούθηση παραγγελίας</p>
          <h1 className="tracktitle">Πού είναι η παραγγελία μου;</h1>
          <p className="tracklede">Γράψε τον αριθμό παραγγελίας για να δεις την κατάσταση της αποστολής σου.</p>
        </header>

        <form className="tracksearch" method="get" action="/track" role="search">
          <label className="tracklabel" htmlFor="track-n">
            Αριθμός παραγγελίας
          </label>
          <div className="trackfield">
            <input
              id="track-n"
              name="n"
              className="trackinput mono"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={32}
              defaultValue={raw}
              placeholder="π.χ. 1042"
              aria-describedby="track-help"
              autoFocus={!queried}
            />
            <button className="btn prim tracksubmit" type="submit">
              Αναζήτηση
            </button>
          </div>
          <p id="track-help" className="trackhelp">
            Θα τον βρεις στο email επιβεβαίωσης της παραγγελίας σου.
          </p>
        </form>

        <section className="trackresult">
          {state.kind === 'idle' ? (
            <div className="trackplaceholder">
              <span className="trackph-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  <rect x="3" y="7" width="18" height="13" rx="2" />
                  <path d="M3 11h18M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                </svg>
              </span>
              <p className="trackph-text">Η κατάσταση της παραγγελίας σου θα εμφανιστεί εδώ.</p>
            </div>
          ) : null}

          {state.kind === 'not-found' ? (
            <div className="trackmsg is-quiet" role="status">
              <span className="trackmsg-icon" aria-hidden="true">
                ?
              </span>
              <div>
                <p className="trackmsg-title">Δεν βρέθηκε παραγγελία με αυτόν τον αριθμό</p>
                <p className="trackmsg-sub">
                  Έλεγξε τον αριθμό <span className="mono">#{raw}</span> και δοκίμασε ξανά. Ο αριθμός βρίσκεται στο email επιβεβαίωσης.
                </p>
              </div>
            </div>
          ) : null}

          {state.kind === 'rate-limited' ? (
            <div className="trackmsg is-quiet" role="status">
              <span className="trackmsg-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7.5v5l3.5 2" />
                </svg>
              </span>
              <div>
                <p className="trackmsg-title">Πολλές αναζητήσεις</p>
                <p className="trackmsg-sub">Δοκίμασε ξανά σε λίγο.</p>
              </div>
            </div>
          ) : null}

          {state.kind === 'error' ? (
            <div className="trackmsg is-quiet" role="status">
              <span className="trackmsg-icon" aria-hidden="true">
                !
              </span>
              <div>
                <p className="trackmsg-title">Κάτι πήγε στραβά</p>
                <p className="trackmsg-sub">Δεν μπορέσαμε να φέρουμε την κατάσταση αυτή τη στιγμή. Δοκίμασε ξανά σε λίγο.</p>
              </div>
            </div>
          ) : null}

          {state.kind === 'ok' ? <TrackCard data={state.data} /> : null}
        </section>

        <footer className="trackfoot">
          <p className="tracknote">
            Επίσημη σελίδα παρακολούθησης. Δεν εμφανίζονται προσωπικά στοιχεία — μόνο η κατάσταση της αποστολής.
          </p>
        </footer>
      </div>
    </main>
  );
}

function TrackCard({ data }: { data: TrackResponse }) {
  const accent = STATUS_ACCENT[data.status] ?? 'is-idle';
  const dlvAccent = data.delivery ? DELIVERY_ACCENT[data.delivery.state] ?? 'is-transit' : '';
  return (
    <article className="trackok">
      <div className="trackhero">
        <p className="trackorder mono">Παραγγελία #{data.orderNumber}</p>
        <p className={`trackstatus ${accent}`}>
          <span className="trackstatus-dot" aria-hidden="true" />
          {data.statusLabel}
        </p>
      </div>

      <div className="trackpipe">
        <Pipeline steps={data.steps} />
      </div>

      {data.delivery ? (
        <div className="trackdelivery">
          <span className="trackdelivery-label">Αποστολή δέματος</span>
          <span className={`pclbadge ${dlvAccent}`}>
            <span className="pcldot" aria-hidden="true" />
            {data.delivery.label}
          </span>
        </div>
      ) : null}

      {data.trackingUrl ? (
        <a className="tracklink" href={data.trackingUrl} target="_blank" rel="noreferrer noopener">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 7h13v10H3zM16 10h3l2 3v4h-5z" />
            <circle cx="7" cy="18" r="1.6" />
            <circle cx="18" cy="18" r="1.6" />
          </svg>
          Παρακολούθηση BOX NOW
          <span aria-hidden="true" className="tracklink-arrow">
            →
          </span>
        </a>
      ) : null}

      <p className="trackupdated">
        Τελευταία ενημέρωση: <time dateTime={data.updatedAt}>{formatStamp(data.updatedAt)}</time>
      </p>
    </article>
  );
}
