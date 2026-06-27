import type { OrderStatus } from '@rigo/core';

/** Mirrors @rigo/orchestrator OrderProjection — the PII-masked view the API returns. */
export interface PipelineStep {
  label: string;
  state: 'done' | 'failed' | 'active' | 'pending';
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
  createdAt: string;
  updatedAt: string;
  review?: ReviewInfo;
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
export interface OrderDetailProjection extends OrderProjection {
  payloadAvailable: boolean;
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

export interface HealthEnv {
  env: 'sandbox' | 'production';
  description: string;
  mode: { boxnow: 'live' | 'mock'; oxygen: 'live' | 'mock'; email: 'live' | 'mock' };
  credentials: { boxnow: boolean; oxygen: boolean; email: boolean };
  pdfRetentionDays?: number;
  shopify?: { configured: boolean; lockerKeyConfigured: boolean; notifyCustomer: boolean };
}

export interface SettingsResponse {
  effective: { pdfRetentionDays: number; shopifyLockerKey: string; shopifyNotifyCustomer: boolean };
  overridden: { pdfRetentionDays: boolean; shopifyLockerKey: boolean; shopifyNotifyCustomer: boolean };
}
