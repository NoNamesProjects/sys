import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, isValidSession } from './session';

/** Call at the top of every protected server component. Redirects to /login if unauthenticated. */
export async function requireOperator(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!isValidSession(token)) redirect('/login');
}
