import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE, isValidSession } from '@/lib/session';
import { orchestrator } from '@/lib/orchestrator';

async function authed(): Promise<boolean> {
  const store = await cookies();
  return isValidSession(store.get(SESSION_COOKIE)?.value);
}

export async function GET(): Promise<NextResponse> {
  if (!(await authed())) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    return NextResponse.json(await orchestrator.getSettings());
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}

export async function PUT(req: Request): Promise<NextResponse> {
  if (!(await authed())) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    return NextResponse.json(await orchestrator.putSettings(await req.json()));
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 400 });
  }
}
