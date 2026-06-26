import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE, isValidSession } from '../../../lib/session';
import { orchestrator } from '../../../lib/orchestrator';

export async function POST(req: Request): Promise<NextResponse> {
  const store = await cookies();
  if (!isValidSession(store.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  const { csv, mode } = (await req.json()) as { csv: string; mode: 'dry-run' | 'process' };
  if (!csv || typeof csv !== 'string') return NextResponse.json({ ok: false, error: 'csv required' }, { status: 400 });
  try {
    const result = mode === 'process' ? await orchestrator.processBatch(csv) : await orchestrator.dryRun(csv);
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
