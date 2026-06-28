import type { OrderStatus, DeliveryState } from '@rigo/core';

export type { DeliveryState };

/** Mirrors @rigo/orchestrator OrderProjection — the PII-masked view the API returns. */
export interface PipelineStep {
  label: string;
  state: 'done' | 'failed' | 'active' | 'pending';
}

/** BOX NOW delivery hint (masked list) — state + Greek label, NO PII. */
export interface DeliveryHint {
  state: DeliveryState;
  label: string;
}
/** Delivery detail (dossier) — adds the last-updated timestamp. */
export interface DeliveryDetail extends DeliveryHint {
  updatedAt: string;
}

export interface ReviewInfo {
  reason: string;
  calm: string;
  step: string;
  action: 'retry' | 'resend-email' | 'fix-and-retry' | 'none';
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
  delivery: DeliveryHint | null;
  createdAt: string;
  updatedAt: string;
  review?: ReviewInfo;
}

/**
 * Public customer tracking (Phase D) — the no-PII payload of GET /track/:n. Mirrors
 * @rigo/orchestrator TrackResponse exactly. ZERO customer PII: no name/email/phone/address, no ΜΑΡΚ,
 * voucher, line items or totals — only the order number the customer already has, the derived status
 * + Greek label, the 4 pipeline `steps`, the customer's own BOX NOW tracking link, and the delivery
 * hint (state + label). `status` is the raw status string (drives the accent colour). Reuses the
 * PipelineStep / DeliveryHint shapes above as the step / delivery types.
 */
export interface TrackResponse {
  orderNumber: string;
  status: string;
  statusLabel: string;
  steps: PipelineStep[];
  trackingUrl: string | null;
  delivery: DeliveryHint | null;
  updatedAt: string;
}

/**
 * Operator-only single-order detail. Mirrors @rigo/orchestrator OrderDetailProjection exactly.
 * Money fields are decimal strings like "87.00" (the dashboard formats them, e.g. "87,00 €").
 * payloadAvailable is false when the stored payload was GDPR-purged ⇒ customer/totals/shipping
 * null and lines [].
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
  net: string;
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
/** Phase C credit note (operator-confirmed return) in the dossier — MARK + issue time. */
export interface CreditNoteDetail {
  mark: string;
  issuedAt: string;
}
export interface OrderDetailProjection extends OrderProjection {
  payloadAvailable: boolean;
  delivery: DeliveryDetail | null;
  creditNote: CreditNoteDetail | null;
  customer: ClientCustomer | null;
  isInvoice: boolean;
  issueDate: string | null;
  paymentMethod: string | null;
  paymentStatus: string | null;
  lines: ClientLine[];
  totals: ClientTotals | null;
  shipping: ClientShipping | null;
  notes: string | null;
}

/**
 * Bulk actions (retry / resend-email / reprocess across many orders). One order's failure never
 * aborts the batch — each row carries its own ok/status/error. Mirrors the orchestrator response.
 */
export interface BulkActionResultRow {
  orderNumber: string;
  ok: boolean;
  status: string | null;
  error: string | null;
}
export interface BulkActionResponse {
  results: BulkActionResultRow[];
}

/**
 * Edit / fix-and-reprocess patch. Mirrors @rigo/orchestrator OrderEditPatch. Only the listed fields
 * are editable; `lines` REPLACES the order lines wholesale when provided. vatNumber stays optional
 * unless the order isInvoice. The orchestrator re-validates and returns the updated dossier.
 */
export interface OrderEditPatch {
  customer?: {
    email?: string;
    phone?: string;
    vatNumber?: string | null;
    address?: { line1?: string; number?: string; city?: string; postalCode?: string };
  };
  shipping?: { lockerId?: string };
  lines?: Array<{ description: string; quantity: string | number; unitNetValue: string; vatCategory: string; sku?: string; discount?: string }>;
}

export interface HealthEnv {
  env: 'sandbox' | 'production';
  description: string;
  mode: { boxnow: 'live' | 'mock'; oxygen: 'live' | 'mock'; email: 'live' | 'mock'; alerts: 'email' | 'telegram' | 'mock' };
  credentials: { boxnow: boolean; oxygen: boolean; email: boolean };
  pdfRetentionDays?: number;
  shopify?: { configured: boolean; lockerKeyConfigured: boolean; notifyCustomer: boolean };
  /** Failure-alert diagnostic: channel + configured boolean only — never the token/recipient value. */
  alerts?: { channel: 'email' | 'telegram' | 'mock'; configured: boolean };
}

export interface SettingsResponse {
  effective: { pdfRetentionDays: number; shopifyLockerKey: string; shopifyNotifyCustomer: boolean };
  overridden: { pdfRetentionDays: boolean; shopifyLockerKey: boolean; shopifyNotifyCustomer: boolean };
}

/**
 * Phase C (5) analytics — env-scoped over an optional created_at window. Mirrors GET /stats.
 * Money is decimal strings ("0.00"); successRate is 0..1; avgHoursToDone is null when no DONE order.
 */
export interface StatsResponse {
  total: number;
  byStatus: Record<string, number>;
  successRate: number;
  volumeByDay: Array<{ day: string; count: number }>;
  issued: { count: number; gross: string; vat: string };
  topFailures: Array<{ code: string; count: number }>;
  avgHoursToDone: number | null;
}

/** Phase C (6) audit viewer — append-only log entry. detail is PII-free by construction. */
export interface AuditEntry {
  id: number;
  at: string;
  action: string;
  detail: string | null;
}
export interface AuditResponse {
  entries: AuditEntry[];
  total: number;
}
