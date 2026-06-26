/**
 * ADR-010 — one source-of-truth PII path list, shared by pino redaction and the DB/HTTP
 * persistence scrubber. pino only covers logs; `scrubForPersistence` covers DB columns and
 * HTTP `error.details` so an upstream body that echoes a recipient address/phone never lands
 * in SQLite or a response.
 */

/** Field names anywhere in an object tree that carry PII and must be censored. */
export const PII_KEYS = [
  'email',
  'phone',
  'contactNumber',
  'contactPhoneNumber',
  'contactEmail',
  'mobile',
  'telephone',
  'name',
  'contactName',
  'surname',
  'company_name',
  'companyName',
  'vatNumber',
  'vat_number',
  'afm',
  'address',
  'addressLine1',
  'addressLine2',
  'street',
  'number',
  'city',
  'zip_code',
  'postalCode',
] as const;

/**
 * pino redaction paths. pino wildcards are one-level-deep, so we list the common wrappers
 * explicitly. Keep this aligned with PII_KEYS when log shapes change.
 */
export const REDACT_PATHS: string[] = (() => {
  const wrappers = ['', 'order.', 'ctx.', 'context.', 'ctx.order.', 'req.body.', 'payload.', 'recipient.', 'customer.'];
  const paths = new Set<string>();
  for (const w of wrappers) {
    for (const k of PII_KEYS) paths.add(`${w}${k}`);
    paths.add(`${w}*.email`);
    paths.add(`${w}*.phone`);
  }
  return [...paths];
})();

const PII_KEY_SET = new Set<string>(PII_KEYS);
const REDACTED = '[redacted]';

/** True for the long opaque blobs an upstream may return (raw HTML/body). */
function looksLikeRawUpstreamBody(value: string): boolean {
  return value.length > 2000 || /<\/?[a-z][\s\S]*>/i.test(value);
}

/**
 * Deep-clone `value`, replacing any PII-keyed field with `[redacted]` and dropping raw
 * upstream bodies. Use before writing to a DB column or an HTTP error envelope.
 */
export function scrubForPersistence<T>(value: T, depth = 0): T {
  if (depth > 12 || value == null) return value;
  if (typeof value === 'string') {
    return (looksLikeRawUpstreamBody(value) ? REDACTED : value) as unknown as T;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((v) => scrubForPersistence(v, depth + 1)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (PII_KEY_SET.has(k)) {
      out[k] = REDACTED;
    } else if (k === 'body' || k === 'rawBody' || k === 'responseBody') {
      out[k] = REDACTED;
    } else {
      out[k] = scrubForPersistence(v, depth + 1);
    }
  }
  return out as T;
}
