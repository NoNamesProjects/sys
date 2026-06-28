/**
 * Shared, dependency-free formatters for the «Αποστολή» dashboard (Phase C: /stats, /audit,
 * credit-note). Greek-locale, exact-decimal money (never re-parses to float). Pure functions, so
 * they are safe to import from BOTH server components and client components.
 */

/** Decimal string "1234.5" → Greek "1.234,50 €". Mirrors ClientDossier.formatMoney (stays exact). */
export function formatMoney(dec: string | null | undefined, currency = 'EUR'): string {
  if (dec == null) return '—';
  const neg = dec.trim().startsWith('-');
  const [intRaw, fracRaw = ''] = dec.replace('-', '').trim().split('.');
  const frac = (fracRaw + '00').slice(0, 2);
  const grouped = (intRaw || '0').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const sym = currency === 'EUR' ? '€' : currency;
  return `${neg ? '-' : ''}${grouped},${frac} ${sym}`;
}

/** ISO instant → Greek "28/06/2026 14:30". */
export function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('el-GR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

/** "YYYY-MM-DD" → Greek "Δευ 28/06" (weekday + day/month) for the volume-chart aria/title. */
export function formatDayLong(day: string): string {
  try {
    return new Date(`${day}T00:00:00`).toLocaleDateString('el-GR', {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return day;
  }
}

/** "YYYY-MM-DD" → compact "28/06" for the bar labels. */
export function formatDayShort(day: string): string {
  const [, m, d] = day.split('-');
  return d && m ? `${d}/${m}` : day;
}

/** Number → Greek 1-decimal string ("3,4"); null → "—". */
export function formatHours(n: number | null): string {
  if (n == null) return '—';
  return n.toLocaleString('el-GR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
