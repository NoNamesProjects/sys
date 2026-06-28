import type { DeliveryState, DeliveryDetail } from '@/lib/types';

/**
 * Parcel delivery state — a calm, SECONDARY status line for the dossier «Παραστατικά» card.
 * The Greek word (delivery.label) always carries the meaning, so the state is never
 * signalled by colour alone (WCAG 1.4.1); the dot is decorative (aria-hidden).
 *
 * Accent per state reuses the design tokens:
 *   DELIVERED                → green   (done)
 *   IN_TRANSIT / IN_LOCKER   → teal    (moving)
 *   PENDING_PICKUP           → neutral (not yet moving)
 *   RETURNED / CANCELLED     → terra   (attention; --terra-ink text for AA)
 * Pure presentational (no client state) so it renders inside the server dossier.
 */
const ACCENT: Record<DeliveryState, string> = {
  DELIVERED: 'is-delivered',
  IN_TRANSIT: 'is-transit',
  IN_LOCKER: 'is-locker',
  PENDING_PICKUP: 'is-pickup',
  RETURNED: 'is-returned',
  CANCELLED: 'is-cancelled',
};

function formatStamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString('el-GR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

export function DeliveryLine({ delivery }: { delivery: DeliveryDetail }) {
  const accent = ACCENT[delivery.state] ?? 'is-transit';
  return (
    <div className="dlvrow">
      <span className="dlvlabel">Αποστολή δέματος</span>
      <span className={`pclbadge ${accent}`}>
        <span className="pcldot" aria-hidden="true" />
        {delivery.label}
      </span>
      {delivery.updatedAt ? (
        <time className="dlvstamp mono" dateTime={delivery.updatedAt}>
          {formatStamp(delivery.updatedAt)}
        </time>
      ) : null}
    </div>
  );
}
