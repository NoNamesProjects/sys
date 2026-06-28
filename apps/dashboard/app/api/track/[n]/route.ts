import { NextResponse } from 'next/server';
import { orchestrator } from '@/lib/orchestrator';

/**
 * PUBLIC tracking proxy — the customer-facing JSON mirror of the orchestrator's GET /track/:n.
 * No session is required (the page is public), but the proxy keeps ORCHESTRATOR_URL + the
 * X-Rigo-Secret server-side: orchestrator.track() adds the secret, which the public /track route on
 * the orchestrator (on its onRequest allowlist) simply ignores.
 *
 * Responses faithfully mirror the upstream public contract:
 *   200 → TrackResponse (no PII)
 *   404 → { ok:false, error:{ code:'RIGO_NOT_FOUND' } }     (never reveals whether other orders exist)
 *   429 → { ok:false, error:{ code:'RIGO_RATE_LIMITED' } }  (upstream fixed-window limiter)
 *   503 → { ok:false, error:{ code:'RIGO_UNAVAILABLE' } }
 *
 * NOTE: a real deploy should also front this with an edge rate-limiter; the orchestrator's in-memory
 * limiter is the dependency-free baseline.
 */

export const dynamic = 'force-dynamic';

function classify(e: unknown): 404 | 429 | 503 {
  const msg = e instanceof Error ? e.message : String(e);
  if (/→\s*404/.test(msg) || /RIGO_NOT_FOUND/.test(msg)) return 404;
  if (/→\s*429/.test(msg) || /RIGO_RATE_LIMITED/.test(msg)) return 429;
  return 503;
}

const ERROR_CODE: Record<number, string> = {
  404: 'RIGO_NOT_FOUND',
  429: 'RIGO_RATE_LIMITED',
  503: 'RIGO_UNAVAILABLE',
};

export async function GET(_req: Request, { params }: { params: Promise<{ n: string }> }): Promise<NextResponse> {
  const { n } = await params;
  const orderNumber = (n ?? '').trim();
  if (!orderNumber) {
    return NextResponse.json({ ok: false, error: { code: 'RIGO_NOT_FOUND' } }, { status: 404 });
  }
  try {
    const data = await orchestrator.track(orderNumber);
    return NextResponse.json(data, { status: 200 });
  } catch (e) {
    const status = classify(e);
    return NextResponse.json({ ok: false, error: { code: ERROR_CODE[status] } }, { status });
  }
}
