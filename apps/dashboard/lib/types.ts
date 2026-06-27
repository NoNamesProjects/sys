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
