import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE, isValidSession } from '../../../lib/session';
import { orchestrator } from '../../../lib/orchestrator';

type BulkAction = 'retry' | 'resend-email' | 'reprocess';
const ACTIONS: BulkAction[] = ['retry', 'resend-email', 'reprocess'];

/** Multi-select bulk actions. One order's failure never aborts the batch (orchestrator-enforced). */
export async function POST(req: Request): Promise<NextResponse> {
  const store = await cookies();
  if (!isValidSession(store.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  let body: { orderNumbers?: unknown; action?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid body' }, { status: 400 });
  }

  const orderNumbers = Array.isArray(body.orderNumbers) ? body.orderNumbers.filter((x): x is string => typeof x === 'string') : [];
  const action = body.action as BulkAction;
  if (orderNumbers.length === 0 || !ACTIONS.includes(action)) {
    return NextResponse.json({ ok: false, error: 'orderNumbers and a valid action are required' }, { status: 400 });
  }

  try {
    const result = await orchestrator.bulkAction(orderNumbers, action);
    return NextResponse.json({ ok: true, results: result.results });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
