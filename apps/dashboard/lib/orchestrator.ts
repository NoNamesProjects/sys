import 'server-only';
import type { HealthEnv, OrderDetailProjection, OrderProjection, SettingsResponse } from './types';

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
  getSettings: () => call<SettingsResponse>('/settings'),
  putSettings: (patch: Record<string, unknown>) => call<SettingsResponse & { ok: boolean }>('/settings', { method: 'PUT', body: JSON.stringify(patch) }),
};
