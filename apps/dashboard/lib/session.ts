import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Minimal single-operator session (ADR — single-operator-admin-session). A signed cookie; no DB.
 * When DASHBOARD_OPERATOR_PASSWORD_HASH is unset the dashboard runs in OPEN DEV MODE (no auth).
 */
export const SESSION_COOKIE = 'rigo_session';
const SECRET = process.env.DASHBOARD_SESSION_SECRET ?? 'dev-session-secret-change-me';

export function authConfigured(): boolean {
  return Boolean(process.env.DASHBOARD_OPERATOR_PASSWORD_HASH);
}

function sign(value: string): string {
  return createHmac('sha256', SECRET).update(value).digest('hex');
}

/** Issue a session token (value.signature). */
export function issueSession(): string {
  const value = `operator.${Date.now()}`;
  return `${value}.${sign(value)}`;
}

export function isValidSession(token: string | undefined): boolean {
  if (!authConfigured()) return true; // open dev mode
  if (!token) return false;
  const idx = token.lastIndexOf('.');
  if (idx < 0) return false;
  const value = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = sign(value);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
