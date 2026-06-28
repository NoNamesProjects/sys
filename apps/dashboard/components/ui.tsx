import Link from 'next/link';
import type { HealthEnv, OrderProjection, PipelineStep } from '../lib/types';

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('el-GR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
}

export function EnvBar({ health }: { health: HealthEnv }) {
  const live = health.env === 'production';
  return (
    <div className={`envbar ${live ? 'lv' : 'sb'}`}>
      <span className="envdot" />
      {live ? 'Ζωντανό περιβάλλον — εκδίδονται πραγματικά νόμιμα παραστατικά myDATA.' : 'Δοκιμαστικό περιβάλλον — δεν εκδίδονται πραγματικά παραστατικά.'}
      <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 600 }}>
        BOX NOW: {health.mode.boxnow} · Oxygen: {health.mode.oxygen} · Email: {health.mode.email}
      </span>
    </div>
  );
}

const badgeClass: Record<string, string> = {
  DONE: 'done',
  IN_PROGRESS: 'prog',
  DRY_RUN_OK: 'prog',
  NEEDS_REVIEW: 'attn',
  ERROR_EMAIL: 'attn',
  FAILED: 'attn',
  PENDING: 'idle',
};

export function StatusBadge({ status, label }: { status: string; label: string }) {
  return (
    <span className={`badge ${badgeClass[status] ?? 'idle'}`}>
      <span className="bd" />
      {label}
    </span>
  );
}

export function Pipeline({ steps }: { steps: PipelineStep[] }) {
  return (
    <div className="pipe">
      {steps.map((s, i) => {
        const prevDone = i > 0 && steps[i - 1]?.state === 'done';
        const connCls = i === 0 ? 'none' : prevDone ? 'fill' : '';
        const mark = s.state === 'done' ? '✓' : s.state === 'failed' ? '!' : '';
        return (
          <div key={s.label} className={`step ${s.state}`}>
            <i className={`conn ${connCls}`} />
            <span className="dot">{mark}</span>
            <span className="slabel">{s.label}</span>
          </div>
        );
      })}
    </div>
  );
}

export function SummaryChips({ orders }: { orders: OrderProjection[] }) {
  const count = (pred: (o: OrderProjection) => boolean) => orders.filter(pred).length;
  const done = count((o) => o.status === 'DONE');
  const progress = count((o) => o.status === 'IN_PROGRESS' || o.status === 'DRY_RUN_OK');
  const review = count((o) => o.status === 'NEEDS_REVIEW' || o.status === 'ERROR_EMAIL' || o.status === 'FAILED');
  const pending = count((o) => o.status === 'PENDING');
  return (
    <div className="chips">
      <div className="chip">
        <span className="chipdot cd-green" />
        <div>
          <div className="num mono">{done}</div>
          <div className="lab">Ολοκληρώθηκαν</div>
        </div>
      </div>
      <div className="chip">
        <span className="chipdot cd-indigo" />
        <div>
          <div className="num mono">{progress}</div>
          <div className="lab">Σε εξέλιξη</div>
        </div>
      </div>
      <div className={`chip${review ? ' attn' : ''}`}>
        <span className="chipdot cd-terra" />
        <div>
          <div className="num mono">{review}</div>
          <div className="lab">Χρειάζονται έλεγχο</div>
        </div>
      </div>
      <div className="chip">
        <span className="chipdot cd-idle" />
        <div>
          <div className="num mono">{pending}</div>
          <div className="lab">Σε αναμονή</div>
        </div>
      </div>
    </div>
  );
}

/**
 * Optional multi-select wiring for the table. Kept hook-free so OrderTable stays a *shared*
 * component (renders on the server when omitted, in the client OrderWorkboard when present).
 * The master "select all" + indeterminate lives in OrderWorkboard's toolbar, not here.
 */
export interface OrderTableSelection {
  selected: ReadonlySet<string>;
  onToggle: (orderNumber: string) => void;
}

export function OrderTable({ orders, linkBase, selection }: { orders: OrderProjection[]; linkBase?: string; selection?: OrderTableSelection }) {
  return (
    <div className="card">
      <div className={`othead${selection ? ' selhead' : ''}`}>
        {selection ? <div aria-hidden="true" /> : null}
        <div>Παραγγελία</div>
        <div>Voucher / MARK</div>
        <div>Ημερομηνία</div>
        <div style={{ textAlign: 'center' }}>Ροή επεξεργασίας</div>
        <div>Κατάσταση</div>
      </div>
      {orders.map((o, i) => {
        const flag = o.status === 'NEEDS_REVIEW' || o.status === 'FAILED';
        const sel = selection?.selected.has(o.orderNumber) ?? false;
        // Masked-list parcel hint — state + Greek label only, never any PII.
        const dlv = o.delivery;
        return (
          <div
            key={o.orderNumber}
            className={`orow${selection ? ' selrow' : ''}${flag ? ' flag' : ''}${sel ? ' on' : ''}${i === orders.length - 1 ? ' last' : ''}`}
          >
            {selection ? (
              <label className="selcell">
                <input
                  type="checkbox"
                  className="ckbox"
                  checked={sel}
                  onChange={() => selection.onToggle(o.orderNumber)}
                  aria-label={`Επιλογή παραγγελίας #${o.orderNumber}`}
                />
              </label>
            ) : null}
            <div className="oid mono">
              {linkBase ? <Link href={`${linkBase}/${encodeURIComponent(o.orderNumber)}`}>#{o.orderNumber}</Link> : <>#{o.orderNumber}</>}
            </div>
            <div className="ocust mono" style={{ fontSize: 12.5 }}>
              {o.voucher ?? '—'}
              {o.mark ? <span style={{ color: 'var(--mut)' }}> · {o.mark}</span> : null}
            </div>
            <div className="mono" style={{ fontSize: 12.5, color: 'var(--mut)' }}>{formatDate(o.createdAt)}</div>
            <Pipeline steps={o.pipeline} />
            <div className="ostatus">
              <StatusBadge status={o.status} label={o.statusLabel} />
              {dlv ? (
                <span className="dlvhint mono" title={`Αποστολή δέματος: ${dlv.label}`}>
                  <span className="sr-only">Αποστολή δέματος: </span>
                  {dlv.label}
                </span>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
