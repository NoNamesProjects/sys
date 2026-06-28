/**
 * Phase B (3) — BOX NOW delivery tracking. The canonical delivery-state enum + Greek labels live
 * here (shared by the orchestrator projection and the dashboard), plus a tolerant mapper from the
 * many status strings a BOX NOW webhook may send to our enum.
 *
 * This is INFORMATIONAL: it is orthogonal to the pipeline OrderStatus (which tracks issuing the
 * label/receipt/email). A parcel can be DELIVERED while the order is still NEEDS_REVIEW, etc.
 */

export const DELIVERY_STATES = [
  'PENDING_PICKUP',
  'IN_TRANSIT',
  'IN_LOCKER',
  'DELIVERED',
  'RETURNED',
  'CANCELLED',
] as const;

export type DeliveryState = (typeof DELIVERY_STATES)[number];

/** Greek (Αποστολή) labels for each delivery state. */
export const DELIVERY_LABELS: Record<DeliveryState, string> = {
  PENDING_PICKUP: 'Αναμονή παραλαβής',
  IN_TRANSIT: 'Σε μεταφορά',
  IN_LOCKER: 'Στο locker',
  DELIVERED: 'Παραδόθηκε',
  RETURNED: 'Επιστροφή',
  CANCELLED: 'Ακυρώθηκε',
};

/** Terminal states — once here the parcel lifecycle is finished (no auto-default to IN_TRANSIT). */
export const TERMINAL_DELIVERY_STATES: ReadonlySet<DeliveryState> = new Set<DeliveryState>([
  'DELIVERED',
  'RETURNED',
  'CANCELLED',
]);

export function isDeliveryState(v: unknown): v is DeliveryState {
  return typeof v === 'string' && (DELIVERY_STATES as readonly string[]).includes(v);
}

/**
 * Best-effort map a BOX NOW status string → our enum. BOX NOW's webhook payloads are tolerant and
 * the exact vocabulary is store-/event-specific, so this normalizes the string (lowercase, strip
 * separators, accents) and matches by keyword. Order matters: terminal + locker checks come BEFORE
 * the generic in-transit catch-all so "delivered to locker" reads as IN_LOCKER, not DELIVERED.
 *
 * Unknown, non-terminal strings default to IN_TRANSIT (a safe non-terminal "something happened").
 * Returns null only for an empty/whitespace status (caller decides what to do).
 */
export function mapBoxNowStatus(raw: string | undefined | null): DeliveryState | null {
  const s = (raw ?? '')
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // strip Greek/Latin accents
    .replace(/[\s._\-]+/g, '');
  if (!s) return null;

  // ── terminal first ──
  if (/cancel|akyr|ακυρ/.test(s)) return 'CANCELLED';
  if (/return|sender|epistrof|επιστροφ/.test(s)) return 'RETURNED';

  // ── in the locker / ready for collection (must beat "delivered" because of "deliveredtolocker") ──
  if (/locker|inapm|atapm|todestination|atdestination|readyforpickup|readyforcollection|availableforpickup|availableforcollection|arrivedatlocker|deliveredtolocker|sequestered/.test(s)) {
    return 'IN_LOCKER';
  }

  // ── collected by the customer / fully delivered (Greek παραδόθηκε → 'παραδ') ──
  if (/delivered|collected|completed|pickedupbycustomer|paradothk|παραδ/.test(s)) {
    return 'DELIVERED';
  }

  // ── not yet picked up from the merchant (Greek «Αναμονή παραλαβής» → 'αναμον') ──
  if (/pendingpickup|awaitingpickup|created|registered|announced|new|labelcreated|requested|booked|toship|αναμον/.test(s)) {
    return 'PENDING_PICKUP';
  }

  // ── on the move ──
  if (/intransit|transit|pickedup|collectedfrommerchant|hub|warehouse|sorting|outfordelivery|onroute|enroute|onthego|metafora|μεταφορ/.test(s)) {
    return 'IN_TRANSIT';
  }

  // unknown, non-terminal → safe default
  return 'IN_TRANSIT';
}
