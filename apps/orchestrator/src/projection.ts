import { STATUS_CHIPS, PIPELINE_LABELS, DELIVERY_LABELS, computeOrderTotals, type DeliveryState, type Order, type OrderRecord, type OrderStatus, type SubStepState } from '@rigo/core';

/**
 * PII-masked order projection for the dashboard (ADR-006/010). The idempotency store never held
 * customer PII; this only exposes safe identifiers (voucher, MARK, tracking/QR) + derived UI state.
 */

export type RecoveryAction = 'retry' | 'resend-email' | 'fix-and-retry' | 'none';

export interface PipelineStep {
  label: string; // Greek (Ετικέτα/Απόδειξη/Email/Έτοιμο)
  state: 'done' | 'failed' | 'active' | 'pending';
}

/** Tiny BOX NOW delivery hint for the masked list — state + Greek label only, NO PII. */
export interface DeliveryHint {
  state: DeliveryState;
  label: string;
}
/** Delivery detail for the dossier — adds when it was last updated. */
export interface DeliveryDetail extends DeliveryHint {
  updatedAt: string;
}

export interface OrderProjection {
  orderNumber: string;
  status: OrderStatus;
  statusLabel: string;
  statusColour: string;
  pipeline: PipelineStep[];
  voucher: string | null;
  trackingUrl: string | null;
  mark: string | null;
  qrUrl: string | null;
  iviewUrl: string | null;
  delivery: DeliveryHint | null; // null until a BOX NOW delivery webhook/dev-simulate sets it
  createdAt: string;
  updatedAt: string;
  review?: { reason: string; calm: string; step: string; action: RecoveryAction };
}

function stepState(s: SubStepState): PipelineStep['state'] {
  if (s === 'DONE') return 'done';
  if (s === 'FAILED' || s === 'UNCERTAIN') return 'failed';
  if (s === 'IN_FLIGHT') return 'active';
  return 'pending';
}

/** The 4 visible pipeline steps (Ετικέτα→Απόδειξη→Email→Έτοιμο). Shared by the masked list
 *  projection and the public no-PII tracking projection so they never drift. */
function buildPipeline(record: OrderRecord): PipelineStep[] {
  const states = [stepState(record.subSteps.boxnow), stepState(record.subSteps.oxygen), stepState(record.subSteps.email)];
  // 4th "Έτοιμο" step is done only when the whole order is DONE.
  const readyState: PipelineStep['state'] = record.status === 'DONE' ? 'done' : 'pending';
  return [...states, readyState].map((state, i) => ({ label: PIPELINE_LABELS[i]!, state }));
}

function reviewFor(record: OrderRecord): OrderProjection['review'] | undefined {
  const errCode = (record.error?.code as string | undefined) ?? '';
  if (record.status === 'NEEDS_REVIEW') {
    if (record.subSteps.oxygen === 'UNCERTAIN') {
      return {
        step: 'Απόδειξη',
        reason: 'Η έκδοση της απόδειξης δεν επιβεβαιώθηκε (πιθανό προσωρινό σφάλμα παρόχου).',
        calm: 'Η ετικέτα BOX NOW δημιουργήθηκε. Δεν επανεκδίδεται αυτόματα — έλεγξε στο Pelatologio πριν επαναλάβεις.',
        action: 'retry',
      };
    }
    if (errCode === 'OXYGEN_VALIDATION') {
      return {
        step: 'Απόδειξη',
        reason: 'Το παραστατικό απορρίφθηκε από έλεγχο στοιχείων (π.χ. λείπει ΑΦΜ ή λάθος κατηγορία).',
        calm: 'Η ετικέτα δημιουργήθηκε κανονικά — εκκρεμεί μόνο το παραστατικό. Διόρθωσε και επανάλαβε.',
        action: 'fix-and-retry',
      };
    }
    return {
      step: 'Απόδειξη',
      reason: 'Η απόδειξη χρειάζεται έλεγχο.',
      calm: 'Η ετικέτα δημιουργήθηκε. Καμία διπλή έκδοση — η επανάληψη είναι ελεγχόμενη.',
      action: 'retry',
    };
  }
  if (record.status === 'ERROR_EMAIL') {
    return {
      step: 'Email',
      reason: 'Η απόδειξη εκδόθηκε κανονικά, αλλά το email δεν στάλθηκε.',
      calm: 'Καμία ενέργεια δεν χάθηκε — η επαναποστολή δεν δημιουργεί νέο παραστατικό.',
      action: 'resend-email',
    };
  }
  if (record.status === 'FAILED') {
    return {
      step: 'Ετικέτα',
      reason: 'Δεν δημιουργήθηκε ετικέτα BOX NOW (π.χ. λείπει τηλέφωνο ή locker).',
      calm: 'Καμία χρέωση δεν έγινε — διόρθωσε τα στοιχεία και επανάλαβε.',
      action: 'fix-and-retry',
    };
  }
  return undefined;
}

export function toProjection(record: OrderRecord): OrderProjection {
  const chip = STATUS_CHIPS[record.status];
  const bx = record.results.boxnow ?? {};
  const ox = record.results.oxygen ?? {};
  const pipeline = buildPipeline(record);

  const review = reviewFor(record);
  const delivery: DeliveryHint | null = record.delivery
    ? { state: record.delivery.state, label: DELIVERY_LABELS[record.delivery.state] }
    : null;
  return {
    orderNumber: record.orderNumber,
    status: record.status,
    statusLabel: chip.label,
    statusColour: chip.hex,
    pipeline,
    voucher: (bx.voucher as string) ?? null,
    trackingUrl: (bx.trackingUrl as string) ?? null,
    mark: (ox.mark as string) ?? null,
    qrUrl: (ox.qrUrl as string) ?? null,
    iviewUrl: (ox.iviewUrl as string) ?? null,
    delivery,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(review ? { review } : {}),
  };
}

/**
 * PUBLIC customer tracking projection (Phase D) — the no-PII shape served by GET /track/:n. It
 * carries ONLY safe, customer-facing facts: the order number the customer already has, the derived
 * status + Greek label, the 4 pipeline steps, the customer's own BOX NOW tracking link, the parcel
 * delivery hint (state + label, NO timestamp detail) and when it last changed. It deliberately omits
 * EVERY PII/operational field (name/email/phone/address, ΜΑΡΚ, voucher, line items, totals, etc.) —
 * the same pipeline derivation as toProjection is reused so the two never drift.
 */
export interface TrackResponse {
  orderNumber: string;
  status: OrderStatus; // raw status (drives the accent colour client-side)
  statusLabel: string; // Greek
  steps: PipelineStep[]; // the 4 pipeline steps
  trackingUrl: string | null; // the customer's own BOX NOW parcel link — OK to expose
  delivery: DeliveryHint | null; // state + Greek label only (no updatedAt detail)
  updatedAt: string;
}

export function toTrackProjection(record: OrderRecord): TrackResponse {
  const chip = STATUS_CHIPS[record.status];
  const bx = record.results.boxnow ?? {};
  const delivery: DeliveryHint | null = record.delivery
    ? { state: record.delivery.state, label: DELIVERY_LABELS[record.delivery.state] }
    : null;
  return {
    orderNumber: record.orderNumber,
    status: record.status,
    statusLabel: chip.label,
    steps: buildPipeline(record),
    trackingUrl: (bx.trackingUrl as string) ?? null,
    delivery,
    updatedAt: record.updatedAt,
  };
}

/**
 * Operator-only detail projection (ADR-006/010). Unlike toProjection, this DOES expose the
 * customer PII + line items + money for the single-order operator view; it is only ever returned
 * by the secret-gated GET /orders/:n/detail and must never be logged. Money fields are
 * decimal-exact strings via computeOrderTotals (e.g. "87.00"); the dashboard formats for display.
 * When the stored payload was GDPR-purged, `order` is null ⇒ payloadAvailable:false and every
 * PII/derived field is null/empty.
 */
export interface ClientAddress {
  line1?: string;
  number?: string;
  city?: string;
  postalCode?: string;
}
export interface ClientCustomer {
  name: string;
  email: string;
  phone: string;
  vatNumber: string | null;
  countryCode: string;
  address: ClientAddress | null;
}
export interface ClientLine {
  description: string;
  sku: string | null;
  quantity: string;
  unitNetValue: string;
  vatCategory: string;
  net: string; // computeOrderTotals(order).lines[i].net.toFixed2()
}
export interface ClientShipping {
  lockerId: string | null;
  paymentMode: 'prepaid' | 'cod';
  codAmount: string | null;
  compartmentSize: number;
  parcelWeight: number;
}
export interface ClientTotals {
  net: string;
  vat: string;
  gross: string;
  currency: string;
}
/** Phase C credit note in the dossier — the MARK + when it was issued. null until one exists. */
export interface CreditNoteDetail {
  mark: string;
  issuedAt: string;
}
export interface OrderDetailProjection extends OrderProjection {
  payloadAvailable: boolean; // false when the order's stored payload was GDPR-purged
  delivery: DeliveryDetail | null; // dossier carries the updatedAt too; null when never set
  creditNote: CreditNoteDetail | null; // null until an operator-confirmed credit note is issued
  customer: ClientCustomer | null; // null when payloadAvailable === false
  isInvoice: boolean;
  issueDate: string | null;
  paymentMethod: string | null;
  paymentStatus: string | null;
  lines: ClientLine[]; // [] when payload purged
  totals: ClientTotals | null; // null when payload purged
  shipping: ClientShipping | null; // null when payload purged
  notes: string | null;
}

export function toDetailProjection(record: OrderRecord, order: Order | null): OrderDetailProjection {
  const base = toProjection(record);
  const delivery: DeliveryDetail | null = record.delivery
    ? { state: record.delivery.state, label: DELIVERY_LABELS[record.delivery.state], updatedAt: record.delivery.updatedAt }
    : null;
  // The credit note lives in the idempotency store (not the PII payload), so it survives a purge.
  const creditNote: CreditNoteDetail | null = record.creditNote
    ? { mark: record.creditNote.mark, issuedAt: record.creditNote.issuedAt }
    : null;
  if (!order) {
    return {
      ...base,
      payloadAvailable: false,
      delivery,
      creditNote,
      customer: null,
      isInvoice: false,
      issueDate: null,
      paymentMethod: null,
      paymentStatus: null,
      lines: [],
      totals: null,
      shipping: null,
      notes: null,
    };
  }

  const totals = computeOrderTotals(order);
  const lines: ClientLine[] = order.lines.map((l, i) => ({
    description: l.description,
    sku: l.sku ?? null,
    quantity: l.quantity,
    unitNetValue: l.unitNetValue,
    vatCategory: l.vatCategory,
    net: totals.lines[i]!.net.toFixed2(),
  }));

  const addr = order.customer.address;
  const customer: ClientCustomer = {
    name: order.customer.name,
    email: order.customer.email,
    phone: order.customer.phone,
    vatNumber: order.customer.vatNumber ?? null,
    countryCode: order.customer.countryCode,
    address: addr ? { ...addr } : null,
  };

  const shipping: ClientShipping = {
    lockerId: order.shipping.lockerId ?? null,
    paymentMode: order.shipping.paymentMode,
    codAmount: order.shipping.codAmount ?? null,
    compartmentSize: order.shipping.compartmentSize,
    parcelWeight: order.shipping.parcelWeight,
  };

  return {
    ...base,
    payloadAvailable: true,
    delivery,
    creditNote,
    customer,
    isInvoice: order.isInvoice,
    issueDate: order.issueDate ?? null,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    lines,
    totals: { net: totals.net.toFixed2(), vat: totals.vat.toFixed2(), gross: totals.gross.toFixed2(), currency: 'EUR' },
    shipping,
    notes: order.notes ?? null,
  };
}
