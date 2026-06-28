import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE, isValidSession } from '../../../lib/session';
import { orchestrator } from '../../../lib/orchestrator';

const RIGO_CODE = /(RIGO_[A-Z_]+)/;

/** Map the orchestrator's 409 guard code to a clear, calm Greek reason for the operator. */
function greekReason(code: string | undefined): string {
  switch (code) {
    case 'RIGO_NO_RECEIPT':
      return 'Δεν υπάρχει απόδειξη με ΜΑΡΚ για αυτή την παραγγελία — δεν μπορεί να εκδοθεί πιστωτικό.';
    case 'RIGO_CREDIT_EXISTS':
      return 'Υπάρχει ήδη πιστωτικό παραστατικό για αυτή την παραγγελία.';
    default:
      return 'Η έκδοση πιστωτικού δεν ολοκληρώθηκε. Έλεγξε την κατάσταση της παραγγελίας και δοκίμασε ξανά.';
  }
}

export async function POST(req: Request): Promise<NextResponse> {
  const store = await cookies();
  if (!isValidSession(store.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  const { orderNumber } = (await req.json().catch(() => ({}))) as { orderNumber?: string };
  if (!orderNumber) {
    return NextResponse.json({ ok: false, error: 'Λείπει ο αριθμός παραγγελίας.' }, { status: 400 });
  }
  try {
    const projection = await orchestrator.issueCreditNote(orderNumber);
    return NextResponse.json({ ok: true, projection });
  } catch (e) {
    const msg = (e as Error).message;
    const code = msg.match(RIGO_CODE)?.[1];
    // 409 = a precondition guard (no receipt / already exists); anything else is an upstream error.
    const status = /→\s*409:/.test(msg) ? 409 : 502;
    return NextResponse.json({ ok: false, code, error: greekReason(code) }, { status });
  }
}
