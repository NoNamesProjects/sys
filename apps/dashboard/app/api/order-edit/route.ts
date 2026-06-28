import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE, isValidSession } from '../../../lib/session';
import { orchestrator } from '../../../lib/orchestrator';
import type { OrderEditPatch } from '../../../lib/types';

/**
 * lib/orchestrator's `call` throws `orchestrator <path> → <status>: <body[0..200]>` on a non-2xx.
 * We recover the upstream status + the PII-free error shape from that message so the dossier form
 * can highlight field issues (422) or show the purged-payload notice (409). The body is truncated,
 * so for 422 we lift only the issue *paths* (the form supplies its own Greek copy per path) — the
 * first/most-relevant path is always intact.
 */
function interpret(message: string): { http: number; payload: Record<string, unknown> } {
  const m = /→\s*(\d{3})\s*:\s*([\s\S]*)$/.exec(message);
  const upstream = m ? Number(m[1]) : 502;
  const bodyStr = m ? m[2] : '';
  const code = /"code"\s*:\s*"([^"]+)"/.exec(bodyStr)?.[1] ?? null;
  const msg = /"message"\s*:\s*"([^"]+)"/.exec(bodyStr)?.[1] ?? null;

  if (upstream === 422) {
    const paths = [...bodyStr.matchAll(/"path"\s*:\s*"([^"]*)"/g)].map((x) => x[1]).filter(Boolean);
    return { http: 422, payload: { ok: false, status: 422, code: code ?? 'RIGO_VALIDATION', issues: paths.map((p) => ({ path: p })), message: msg } };
  }
  if (upstream === 409) {
    return { http: 409, payload: { ok: false, status: 409, code: code ?? 'RIGO_PAYLOAD_GONE', message: msg ?? 'στοιχεία διαγράφηκαν, δεν γίνεται επεξεργασία' } };
  }
  const http = upstream >= 400 && upstream < 600 ? upstream : 502;
  return { http, payload: { ok: false, status: http, code, message: msg ?? 'Αποτυχία επεξεργασίας' } };
}

export async function POST(req: Request): Promise<NextResponse> {
  const store = await cookies();
  if (!isValidSession(store.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  let body: { orderNumber?: string; patch?: OrderEditPatch; reprocess?: boolean };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid body' }, { status: 400 });
  }

  const { orderNumber, patch, reprocess } = body;
  if (!orderNumber || !patch || typeof patch !== 'object') {
    return NextResponse.json({ ok: false, error: 'orderNumber and patch are required' }, { status: 400 });
  }

  try {
    const detail = await orchestrator.editOrder(orderNumber, patch, reprocess !== false);
    return NextResponse.json({ ok: true, detail });
  } catch (e) {
    const { http, payload } = interpret((e as Error).message);
    return NextResponse.json(payload, { status: http });
  }
}
