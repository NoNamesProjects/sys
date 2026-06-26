import { BoxNowError, TransientError } from '@rigo/core';

/**
 * BOX NOW P-code → typed error mapping (Partner manual §5). The exact error envelope (whether the
 * code lives at body.code, body.errors[].code, or in message text) is not pinned in the manual —
 * TODO-confirm-with-fixture: `extractPCode` is deliberately tolerant and must be validated against
 * a recorded error response before production.
 */

interface PCodeMeta {
  category: 'validation' | 'upstream';
  retryable: boolean;
  message: string;
}

const P_CODES: Record<string, PCodeMeta> = {
  P401: { category: 'validation', retryable: false, message: 'invalid origin location reference' },
  P402: { category: 'validation', retryable: false, message: 'invalid destination location reference' },
  P405: { category: 'validation', retryable: false, message: 'invalid phone number — must be full international format (+30…)' },
  P406: { category: 'validation', retryable: false, message: 'invalid compartment size — must be 1, 2 or 3' },
  P408: { category: 'validation', retryable: false, message: 'amountToBeCollected must be between 0 and 5000' },
  P410: { category: 'upstream', retryable: false, message: 'order number already used (conflict)' },
  P411: { category: 'validation', retryable: false, message: 'not eligible for cash-on-delivery' },
  P416: { category: 'validation', retryable: false, message: 'COD is not allowed for delivery to a home address' },
  P421: { category: 'validation', retryable: false, message: 'invalid weight (0–1,000,000)' },
  P442: { category: 'validation', retryable: false, message: 'invalid limit query parameter — max allowed is 100' },
};

export const ORDER_NUMBER_CONFLICT = 'P410';

/** Tolerant P-code extractor — checks the common envelope shapes. */
export function extractPCode(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const b = body as Record<string, unknown>;
  if (typeof b.code === 'string' && /^P\d{3}$/.test(b.code)) return b.code;
  if (Array.isArray(b.errors)) {
    for (const e of b.errors) {
      const code = (e as Record<string, unknown>)?.code;
      if (typeof code === 'string' && /^P\d{3}$/.test(code)) return code;
    }
  }
  if (typeof b.message === 'string') {
    const m = b.message.match(/\bP\d{3}\b/);
    if (m) return m[0];
  }
  return undefined;
}

/** Map an HTTP status + parsed body into a typed RigoError. */
export function mapBoxNowError(status: number, body: unknown): BoxNowError | TransientError {
  const pcode = extractPCode(body);
  if (pcode && P_CODES[pcode]) {
    const meta = P_CODES[pcode];
    return new BoxNowError(`BOX NOW ${pcode}: ${meta.message}`, {
      code: `BOXNOW_${pcode}`,
      httpStatus: status,
      retryable: meta.retryable,
      category: meta.category,
      safeMessage: meta.message,
      context: { pcode },
    });
  }
  if (status === 429) {
    return new TransientError('BOX NOW rate limited', 'BOXNOW_RATE_LIMIT', { status });
  }
  if (status >= 500) {
    return new TransientError(`BOX NOW server error (${status})`, 'BOXNOW_SERVER', { status });
  }
  return new BoxNowError(`BOX NOW request failed (${status})`, {
    code: 'BOXNOW_HTTP',
    httpStatus: status,
    retryable: false,
    category: 'upstream',
    context: { status, pcode },
  });
}

export function isOrderNumberConflict(err: unknown): boolean {
  return err instanceof BoxNowError && err.code === `BOXNOW_${ORDER_NUMBER_CONFLICT}`;
}
