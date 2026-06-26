/**
 * ADR-003 — one error taxonomy. Every package throws these; nobody defines its own base.
 */

export type ErrorCategory = 'validation' | 'upstream' | 'transient' | 'config' | 'conflict';

export interface RigoErrorEnvelope {
  ok: false;
  orderNumber?: string;
  error: {
    code: string;
    message: string;
    retryable: boolean;
    details?: Record<string, unknown>;
  };
}

export interface RigoErrorOptions {
  code: string;
  category: ErrorCategory;
  httpStatus: number;
  retryable?: boolean;
  /** Operator-facing, PII-free. Falls back to message. */
  safeMessage?: string;
  /** SCRUBBED context only — never raw PII or raw upstream bodies. */
  context?: Record<string, unknown>;
  cause?: unknown;
}

export class RigoError extends Error {
  readonly code: string;
  readonly category: ErrorCategory;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly safeMessage: string;
  readonly context?: Record<string, unknown>;

  constructor(message: string, opts: RigoErrorOptions) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = new.target.name;
    this.code = opts.code;
    this.category = opts.category;
    this.httpStatus = opts.httpStatus;
    this.retryable = opts.retryable ?? opts.category === 'transient';
    this.safeMessage = opts.safeMessage ?? message;
    this.context = opts.context;
  }

  /** Operator-/wire-safe envelope. `details` must already be scrubbed by the caller. */
  toEnvelope(orderNumber?: string): RigoErrorEnvelope {
    return {
      ok: false,
      ...(orderNumber !== undefined ? { orderNumber } : {}),
      error: {
        code: this.code,
        message: this.safeMessage,
        retryable: this.retryable,
        ...(this.context !== undefined ? { details: this.context } : {}),
      },
    };
  }
}

/** Input/contract failure (HTTP 422). Never retryable. */
export class ValidationError extends RigoError {
  /** Field paths + codes only — never the offending PII value. */
  readonly issues: ReadonlyArray<{ path: string; code: string; message: string }>;
  constructor(
    message: string,
    issues: ReadonlyArray<{ path: string; code: string; message: string }> = [],
    code = 'RIGO_VALIDATION',
  ) {
    super(message, { code, category: 'validation', httpStatus: 422, retryable: false, context: { issues } });
    this.issues = issues;
  }
}

/** Misconfiguration (missing key, stale catalog). Fail fast, not retryable. */
export class ConfigError extends RigoError {
  constructor(message: string, code = 'RIGO_CONFIG') {
    super(message, { code, category: 'config', httpStatus: 500, retryable: false });
  }
}

/** Transient (network/5xx/429). Retryable — except where ADR-007 forbids. */
export class TransientError extends RigoError {
  constructor(message: string, code = 'RIGO_TRANSIENT', context?: Record<string, unknown>) {
    super(message, { code, category: 'transient', httpStatus: 503, retryable: true, ...(context ? { context } : {}) });
  }
}

/** Same orderNumber, different canonical hash (ADR-002). HTTP 409. */
export class IdempotencyConflictError extends RigoError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, {
      code: 'RIGO_IDEMPOTENCY_CONFLICT',
      category: 'conflict',
      httpStatus: 409,
      retryable: false,
      ...(context ? { context } : {}),
    });
  }
}

/** Upstream provider rejected the request (4xx) — domain failures like P-codes / 422 from a vendor. */
export class UpstreamApiError extends RigoError {
  constructor(message: string, opts: Omit<RigoErrorOptions, 'category'> & { category?: ErrorCategory }) {
    super(message, { ...opts, category: opts.category ?? 'upstream' });
  }
}

export class BoxNowError extends UpstreamApiError {}
export class OxygenError extends UpstreamApiError {}
export class EmailError extends UpstreamApiError {}

/** The one retry decision used everywhere. ADR-007: provider packages still hard-exclude create-document POSTs. */
export function isRetryable(err: unknown): boolean {
  return err instanceof RigoError ? err.retryable : false;
}

export function isRigoError(err: unknown): err is RigoError {
  return err instanceof RigoError;
}
