import 'server-only';
import type { AuditResponse, BulkActionResponse, DeliveryState, HealthEnv, OrderDetailProjection, OrderEditPatch, OrderProjection, SettingsResponse, StatsResponse, TrackResponse } from './types';

/**
 * Server-only client for the orchestrator. The X-Rigo-Secret + ORCHESTRATOR_URL never reach the
 * browser. Always called from server components / route handlers.
 */
const BASE = process.env.ORCHESTRATOR_URL ?? 'http://localhost:8080';
const SECRET = process.env.RIGO_SHARED_SECRET ?? '';

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', 'x-rigo-secret': SECRET, ...(init.headers ?? {}) },
    cache: 'no-store',
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`orchestrator ${path} → ${res.status}: ${body.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

export interface ListParams {
  status?: string;
  q?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export const orchestrator = {
  health: () => call<HealthEnv>('/health/env'),
  listOrders: (params: ListParams = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v != null && v !== '') qs.set(k, String(v));
    const s = qs.toString();
    return call<{ orders: OrderProjection[]; total: number }>(`/orders${s ? `?${s}` : ''}`);
  },
  getOrder: (n: string) => call<OrderProjection>(`/orders/${encodeURIComponent(n)}`),
  /** Operator-only single-order detail (PII + lines + money). Secret-gated, server-only. */
  getOrderDetail: (n: string) => call<OrderDetailProjection>(`/orders/${encodeURIComponent(n)}/detail`),
  reprocess: (n: string) => call<OrderProjection>(`/orders/${encodeURIComponent(n)}/process`, { method: 'POST' }),
  /** Raw PDF Response, streamed by the dashboard proxy (the orchestrator is internal). */
  getPdf: (n: string, kind: 'label' | 'receipt') =>
    fetch(`${BASE}/orders/${encodeURIComponent(n)}/${kind}.pdf`, { headers: { 'x-rigo-secret': SECRET }, cache: 'no-store' }),
  dryRun: (csv: string) => call<{ valid: number; invalid: number; errors: unknown[]; previews: unknown[] }>('/batches/dry-run', { method: 'POST', body: JSON.stringify({ csv }) }),
  processBatch: (csv: string) => call<{ batchId: string; processed: number; invalid: number; orders: OrderProjection[] }>('/batches', { method: 'POST', body: JSON.stringify({ csv }) }),
  retry: (n: string) => call<OrderProjection>(`/orders/${encodeURIComponent(n)}/retry`, { method: 'POST' }),
  resendEmail: (n: string) => call<OrderProjection>(`/orders/${encodeURIComponent(n)}/resend-email`, { method: 'POST' }),
  /** Run one action (retry/resend-email/reprocess) across many orders; one failure never aborts the batch. */
  bulkAction: (orderNumbers: string[], action: 'retry' | 'resend-email' | 'reprocess') =>
    call<BulkActionResponse>('/orders/bulk-action', { method: 'POST', body: JSON.stringify({ orderNumbers, action }) }),
  /** Edit a stored order and (by default) fix-and-reprocess; returns the updated dossier projection. */
  editOrder: (n: string, patch: OrderEditPatch, reprocess = true) =>
    call<OrderDetailProjection>(`/orders/${encodeURIComponent(n)}/edit`, { method: 'POST', body: JSON.stringify({ patch, reprocess }) }),
  getSettings: () => call<SettingsResponse>('/settings'),
  putSettings: (patch: Record<string, unknown>) => call<SettingsResponse & { ok: boolean }>('/settings', { method: 'PUT', body: JSON.stringify(patch) }),
  /** DEV ONLY (sandbox): simulate a BOX NOW delivery transition so the delivery UI can be demoed. */
  devDelivery: (n: string, state: DeliveryState) =>
    call<OrderDetailProjection>(`/orders/${encodeURIComponent(n)}/dev-delivery`, { method: 'POST', body: JSON.stringify({ state }) }),
  /** Phase C (5) analytics — env-scoped aggregates over an optional from/to (created_at) window. */
  getStats: (params: { from?: string; to?: string } = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v != null && v !== '') qs.set(k, String(v));
    const s = qs.toString();
    return call<StatsResponse>(`/stats${s ? `?${s}` : ''}`);
  },
  /** Phase C (6) audit viewer — newest-first page of the append-only operator log. */
  listAudit: (params: { limit?: number; offset?: number } = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v != null) qs.set(k, String(v));
    const s = qs.toString();
    return call<AuditResponse>(`/audit${s ? `?${s}` : ''}`);
  },
  /** Phase C (7) credit note / return — operator-confirmed; returns the updated dossier projection. */
  issueCreditNote: (n: string) =>
    call<OrderDetailProjection>(`/orders/${encodeURIComponent(n)}/credit-note`, { method: 'POST' }),
  /**
   * Phase D — PUBLIC customer tracking (no PII). The orchestrator's /track/:n route is open (the
   * shared secret call<T> still sends is simply ignored by it), so the dashboard's public /track
   * proxy can fetch it server-side. Returns the no-PII TrackResponse.
   */
  track: (n: string) => call<TrackResponse>(`/track/${encodeURIComponent(n)}`),
};
