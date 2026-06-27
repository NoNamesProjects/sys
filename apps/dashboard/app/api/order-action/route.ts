import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE, isValidSession } from '../../../lib/session';
import { orchestrator } from '../../../lib/orchestrator';

export async function POST(req: Request): Promise<NextResponse> {
  const store = await cookies();
  if (!isValidSession(store.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  const { orderNumber, action } = (await req.json()) as { orderNumber: string; action: 'retry' | 'resend-email' | 'fix-and-retry' | 'reprocess' };
  try {
    const projection =
      action === 'resend-email'
        ? await orchestrator.resendEmail(orderNumber)
        : action === 'reprocess'
          ? await orchestrator.reprocess(orderNumber)
          : await orchestrator.retry(orderNumber);
    return NextResponse.json({ ok: true, projection });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
