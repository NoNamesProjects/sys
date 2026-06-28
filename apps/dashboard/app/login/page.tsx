import Link from 'next/link';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import bcrypt from 'bcryptjs';
import { SESSION_COOKIE, issueSession, authConfigured } from '../../lib/session';
import { BRAND } from '@/lib/brand';

async function login(formData: FormData): Promise<void> {
  'use server';
  const password = String(formData.get('password') ?? '');
  const hash = process.env.DASHBOARD_OPERATOR_PASSWORD_HASH;
  const ok = !authConfigured() || (hash ? bcrypt.compareSync(password, hash) : false);
  if (!ok) redirect('/login?e=1');
  const store = await cookies();
  store.set(SESSION_COOKIE, issueSession(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: 60 * 60 * 12,
  });
  redirect('/');
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams;
  return (
    <div className="loginwrap">
      <form className="logincard" action={login}>
        <div className="brand">
          <div className="logo">{BRAND.mark}</div>
          <div className="bname">{BRAND.name}</div>
        </div>
        <div className="field">Κωδικός διαχειριστή</div>
        <input className="input" type="password" name="password" autoFocus placeholder="••••••••" />
        {e ? <div className="err">Λάθος κωδικός.</div> : null}
        <button className="btn prim" type="submit">
          Είσοδος
        </button>
        {!authConfigured() ? <div className="psub">Λειτουργία ανάπτυξης — δεν έχει οριστεί κωδικός.</div> : null}
        <p className="loginfoot">
          Πελάτης; <Link href="/track">Παρακολούθησε την παραγγελία σου →</Link>
        </p>
      </form>
    </div>
  );
}
