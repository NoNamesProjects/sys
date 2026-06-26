import 'server-only';
import type { HealthEnv, OrderProjection } from './types';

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

export const orchestrator = {
  health: () => call<HealthEnv>('/health/env'),
  listOrders: (status?: string) => call<{ orders: OrderProjection[] }>(`/orders${status ? `?status=${status}` : ''}`),
  getOrder: (n: string) => call<OrderProjection>(`/orders/${encodeURIComponent(n)}`),
  dryRun: (csv: string) => call<{ valid: number; invalid: number; errors: unknown[]; previews: unknown[] }>('/batches/dry-run', { method: 'POST', body: JSON.stringify({ csv }) }),
  processBatch: (csv: string) => call<{ batchId: string; processed: number; invalid: number; orders: OrderProjection[] }>('/batches', { method: 'POST', body: JSON.stringify({ csv }) }),
  retry: (n: string) => call<OrderProjection>(`/orders/${encodeURIComponent(n)}/retry`, { method: 'POST' }),
  resendEmail: (n: string) => call<OrderProjection>(`/orders/${encodeURIComponent(n)}/resend-email`, { method: 'POST' }),
};
