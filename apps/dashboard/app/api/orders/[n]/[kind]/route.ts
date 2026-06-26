import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE, isValidSession } from '@/lib/session';
import { orchestrator } from '@/lib/orchestrator';

/** Stream a label/receipt PDF from the (internal) orchestrator. Session-gated, never cached. */
export async function GET(_req: Request, { params }: { params: Promise<{ n: string; kind: string }> }): Promise<NextResponse> {
  const store = await cookies();
  if (!isValidSession(store.get(SESSION_COOKIE)?.value)) return NextResponse.json({ ok: false }, { status: 401 });
  const { n, kind } = await params;
  if (kind !== 'label' && kind !== 'receipt') return NextResponse.json({ ok: false }, { status: 400 });
  const res = await orchestrator.getPdf(n, kind);
  if (!res.ok) return NextResponse.json({ ok: false, error: 'pdf not found' }, { status: res.status });
  const buf = await res.arrayBuffer();
  return new NextResponse(buf, {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'cache-control': 'private, no-store',
      'content-disposition': `inline; filename="${kind}-${n}.pdf"`,
    },
  });
}
